# Atualizações do EM Android

O aviso aparece na seleção de células quando o tablet está online e o operador já se identificou. O menu **Atualizações** também permite consultar a versão, baixar o APK e abrir a confirmação do Android. Se o Android pedir, autorize o EM como origem da instalação e volte para concluir. O tablet pode continuar trabalhando e instalar em outro momento.

## Publicação

1. Gere o APK com `br.com.mielectric.rmconnect`, o mesmo certificado da instalação e um `versionCode` maior. No build local Gradle, use `:app:createBundleReleaseJsAndAssets --rerun :app:assembleRelease` com as flags de produção, Metro `--reset-cache` e `CI=0` para o Expo aplicar a limpeza do cache. Confira que o Gradle gerou o bundle desta versão, verifique pacote, certificado, versão, permissões e SHA-256, e entre no app online em um tablet piloto para confirmar a oficina e pelo menos uma célula autorizada antes de publicar.
2. Envie o APK ao bucket privado `rm-aplicativo-android` na chave `<version>/<sha256>/em-mi-electric-brasil-<version>-piloto.apk`. A chave de um artefato publicado identifica seu conteúdo e pode ser mantida para atualização manual.
3. No serviço EM do Railway, ajuste `EM_ANDROID_UPDATE_RELEASE` com `version`, `build`, `bytes` e `sha256`. Configure `EM_ANDROID_UPDATE_TARGETS` com o código da oficina e os UUIDs das contas técnicas de tablets cadastrados, no formato `BMA=<uuid1>,<uuid2>`. A API confere o vínculo ativo do tablet e do operador com essa oficina na Central antes de oferecer ou assinar o download. Para suspender novas ofertas, retire `EM_ANDROID_UPDATE_TARGETS` e aplique a configuração.
4. Confira o código observado pelo servidor para cada conta técnica do inventário após o operador voltar a acessar as células. Para recuperar uma instalação, distribua um APK corretivo com código superior pelo canal autorizado.

A primeira instalação com o atualizador é feita por cima da versão atual, pelo [instalador administrativo](https://em-web-production.up.railway.app/android) ou por USB. No piloto, o portal distribui a versão com o atualizador e somente os tablets inscritos recebem a versão seguinte por dentro do EM. A confirmação acontece no Android a cada instalação. O APK é conferido novamente no dispositivo antes de abrir o instalador.
