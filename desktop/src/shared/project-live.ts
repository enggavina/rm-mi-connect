export const projectLiveTabs = ['informacoes', 'roteiro', 'planejamento', 'formularios', 'fotos', 'comentarios'] as const;
export type ProjectLiveTab = typeof projectLiveTabs[number];
export const projectLiveInterval = 5_000;

export function projectLiveTab(tab: unknown): ProjectLiveTab | undefined {
  return projectLiveTabs.find(value => value === tab);
}

export function projectLiveVersion(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}
