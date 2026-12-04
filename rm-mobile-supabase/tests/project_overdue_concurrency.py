"""Run against the disposable loopback database after migrations, with no projects."""

import argparse
import json
from contextlib import closing
from uuid import UUID

import psycopg


BMA = '22900000-0000-4000-8000-000000000001'
BRJ = '22900000-0000-4000-8000-000000000002'
BBH = '22900000-0000-4000-8000-000000000003'
PROJECT = UUID('22900000-0000-4000-8000-000000000101')
NOW = '2026-12-03T03:05:00Z'


def run(connection, instant=NOW):
    return connection.execute('select rm_private.run_project_overdue_v1(%s,1)', (instant,)).fetchone()[0]


def main(port):
    def connect():
        return psycopg.connect(host='127.0.0.1', port=port, dbname='postgres', user='postgres', autocommit=True)

    with closing(connect()) as worker, closing(connect()) as editor:
        assert worker.execute('select count(*) from public.rm_projetos').fetchone()[0] == 0, 'Use a disposable database'
        manifest = json.dumps([{'id': office, 'code': code} for office, code in zip((BMA, BRJ, BBH), ('BMA', 'BRJ', 'BBH'))])
        worker.execute('select rm_private.workshop_adopt_bma_roots_v1(%s::jsonb,%s,0,0)',
                       (manifest, 'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2'))
        with worker.transaction():
            worker.execute("""insert into public.rm_projetos(id,nome,status_pcp,data_contratual)
                values(%s,'LOCAL concorrência EM-002','pendente','2026-12-02T15:00:00Z')""", (PROJECT,))
            worker.execute('insert into rm_private.workshop_project_ownership(id,workshop_id) values(%s,%s)', (PROJECT,BMA))

        with editor.transaction():
            editor.execute("update public.rm_projetos set data_contratual='2026-12-07T15:00:00Z' where id=%s", (PROJECT,))
            locked = run(worker)
            assert locked['state'] == 'pending' and locked['updated'] == 0, locked
        committed = run(worker)
        assert committed['state'] == 'completed' and committed['updated'] == 0, committed
        assert worker.execute('select status_pcp from public.rm_projetos where id=%s',(PROJECT,)).fetchone()[0] == 'pendente'

        worker.execute("update public.rm_projetos set data_contratual='2026-12-02T15:00:00Z' where id=%s", (PROJECT,))
        with worker.transaction():
            first = run(worker, '2026-12-04T03:05:00Z')
            assert first['state'] == 'completed' and first['updated'] == 1, first
            second = run(editor, '2026-12-04T03:05:01Z')
            assert second['state'] == 'busy' and second['updated'] == 0, second
        replay = run(editor, '2026-12-04T03:05:02Z')
        assert replay['state'] == 'already_completed' and replay['total_updated'] == 1, replay
        assert worker.execute('select count(*) from rm_private.project_overdue_events where project_id=%s',(PROJECT,)).fetchone()[0] == 1

        worker.execute("update public.rm_projetos set status_pcp='para_execu__o' where id=%s", (PROJECT,))
        with editor.transaction():
            editor.execute("update public.rm_projetos set status_pcp='executando' where id=%s", (PROJECT,))
            assert run(worker, '2026-12-05T03:05:00Z')['state'] == 'pending'
        assert run(worker, '2026-12-05T03:05:15Z')['updated'] == 0
        assert worker.execute('select status_pcp from public.rm_projetos where id=%s',(PROJECT,)).fetchone()[0] == 'executando'
        assert worker.execute('select count(*) from rm_private.project_overdue_events where project_id=%s',(PROJECT,)).fetchone()[0] == 1

        worker.execute("update public.rm_projetos set status_pcp='para_execu__o' where id=%s", (PROJECT,))
        # A journal failure must roll back the whole attempt, including status.
        try:
            with worker.transaction():
                worker.execute("""alter table rm_private.project_overdue_events
                    add constraint local_reject_test_event check (business_day <> date '2026-12-06')""")
                run(worker, '2026-12-06T03:05:00Z')
            raise AssertionError('Expected an audit insert failure')
        except psycopg.errors.CheckViolation:
            pass
        assert worker.execute('select status_pcp from public.rm_projetos where id=%s',(PROJECT,)).fetchone()[0] == 'para_execu__o'
        assert not worker.execute("select 1 from rm_private.project_overdue_runs where business_day='2026-12-06'").fetchone()
        assert run(worker, '2026-12-06T03:06:00Z')['updated'] == 1

    print('EM-002 concorrência: prazo e status manuais preservados, dois workers, replay e rollback atômico confirmados.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('port', type=int, help='porta do PostgreSQL descartável em 127.0.0.1')
    main(parser.parse_args().port)
