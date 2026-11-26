# Guida di avvio per lo sviluppo

**Aggiornamento:** 26 novembre 2026 (W01). La guida copre l'ambiente di sviluppo
e le verifiche d'installazione. Nodi, gateway, simulatore e proxy non sono ancora
implementati: non esistono comandi per avviarli. Gli esiti registrati sono in
[verifiche/W01-ambiente.md](verifiche/W01-ambiente.md).

## Prerequisiti

| Strumento | Versione | Note |
| --- | --- | --- |
| Node.js | 24.22.3 (`.nvmrc`); accettato `>=24.22.0 <25` | Con `engine-strict` l'installazione fallisce con Node 22 o 25 |
| npm | quello incluso in Node 24.22.x (11.19.1); accettato `>=11.19.0` | Nessuna installazione globale aggiuntiva |
| Git | qualsiasi versione recente | |
| Docker Desktop / Engine con Compose v2 | facoltativo | Solo per la verifica in container e, in futuro, per la demo |

Non servono Python, Visual Studio Build Tools o compilatori: `.npmrc` disattiva
gli script di installazione delle dipendenze e `better-sqlite3` usa i binari
precompilati inclusi nel pacchetto (vedere il registro W01).

Su Windows, se `node --version` non mostra `v24.22.x`, installare Node 24 LTS
(per esempio `winget install OpenJS.NodeJS.LTS`, oppure `nvm install 24.22.3`
con nvm-windows) e riaprire PowerShell.

## Installazione e controlli

In PowerShell usare `npm.cmd` se `npm` è bloccato dalla policy degli script,
senza modificare la policy di sistema. Su Linux e macOS usare `npm`.

```powershell
npm.cmd ci                       # installazione pulita dal lockfile
npm.cmd run typecheck            # TypeScript strict su tutti i workspace
npm.cmd run build                # build del nodo (tsc) e della dashboard (Vite)
npm.cmd test                     # Vitest
npm.cmd run verifica:ambiente    # SQLite, HTTP in-process, Ed25519/SHA-256
npm.cmd run verifica:bundle      # nessuna credenziale nel bundle della dashboard
npm.cmd run verifica             # tutti i controlli precedenti in sequenza
```

`npm ci` richiede `package-lock.json` coerente con i manifest: per aggiungere
una dipendenza usare `npm.cmd install <pacchetto>@<versione> -w <workspace>`
e versionare insieme manifest e lockfile.

## Registrare i controlli sul proprio PC

Dalla radice del repository, sostituendo `<nome>` (per esempio `giovanni`):

```powershell
$log = "documentazione\verifiche\log_W01_windows_<nome>.txt"
$os = Get-CimInstance Win32_OperatingSystem
"### $(Get-Date -Format s) - $($os.Caption) $($os.Version), $env:PROCESSOR_ARCHITECTURE" | Out-File $log -Encoding utf8
"### node $(node --version), npm $(npm.cmd --version)" | Out-File $log -Append -Encoding utf8
foreach ($c in "ci --no-audit --no-fund", "run typecheck", "run build", "test", "run verifica:ambiente", "run verifica:bundle") {
  "`n`$ npm $c" | Out-File $log -Append -Encoding utf8
  cmd /c "npm.cmd $c 2>&1" | Out-File $log -Append -Encoding utf8
  "[exit $LASTEXITCODE]" | Out-File $log -Append -Encoding utf8
}
Select-String -Path $log -Pattern '^\$ npm|^\[exit'
```

Ogni comando deve terminare con `[exit 0]`. Prima di versionare il log,
controllare che non contenga percorsi o dati personali non necessari.

## Verifica in Docker

Con il daemon Docker avviato:

```powershell
$log = "documentazione\verifiche\log_W01_docker_<nome>.txt"
cmd /c "docker version 2>&1" | Out-File $log -Encoding utf8
cmd /c "docker compose version 2>&1" | Out-File $log -Append -Encoding utf8
cmd /c "docker compose -f deploy/verifica-ambiente/compose.yaml build 2>&1" | Out-File $log -Append -Encoding utf8
"[exit build $LASTEXITCODE]" | Out-File $log -Append -Encoding utf8
cmd /c "docker compose -f deploy/verifica-ambiente/compose.yaml run --rm verifica 2>&1" | Out-File $log -Append -Encoding utf8
"[exit run $LASTEXITCODE]" | Out-File $log -Append -Encoding utf8
Select-String -Path $log -Pattern '^\[exit|Esito'
```

L'immagine `node:24.22.3-bookworm-slim` esegue `npm ci` e poi `npm run verifica`
senza rete. Se il daemon non risponde (per esempio `error during connect` o
`Cannot connect to the Docker daemon`), registrare il messaggio nel registro W01:
il percorso di sviluppo locale descritto sopra non dipende da Docker.

## Dashboard in sviluppo

```powershell
npm.cmd run dev -w @iotbt/dashboard
```

Vite ascolta su `http://127.0.0.1:3001` e inoltra `/api` al proxy di lettura
previsto su `127.0.0.1:3000` (P05), non ancora disponibile. La pagina dichiara
che non ci sono dati: non mostra spedizioni o stati fittizi.

## Cosa non versionare

`node_modules/`, `dist/`, database SQLite, file `.env` e chiavi sono esclusi da
`.gitignore`. La verifica d'ambiente crea il proprio database solo nella cartella
temporanea del sistema e la elimina al termine.
