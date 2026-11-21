<#
 Sauvegarde de la base (Windows / PowerShell).
   .\scripts\backup.ps1                       # base de développement (PGlite : dossier apps\api\.data\pglite) -> .\backups\
   .\scripts\backup.ps1 -Docker               # base PostgreSQL du docker-compose.prod.yml (pg_dump)
   .\scripts\backup.ps1 -Dossier D:\sauv -Jours 30
 En mode développement, ARRÊTEZ l'API avant (Ctrl+C) : on copie des fichiers, et une copie faite pendant une écriture peut être incohérente.
 Rotation : les sauvegardes de plus de -Jours jours sont supprimées.
#>
param([string]$Dossier = ".\backups", [int]$Jours = 14, [switch]$Docker)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Dossier | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
if ($Docker) {
  $file = Join-Path $Dossier "carnet-$stamp.dump"
  # cmd /c : redirige les octets bruts du dump sans que PowerShell ne les ré-encode
  cmd /c "docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T db pg_dump -U carnet -d carnet --format=custom --no-owner > `"$file.tmp`""
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$file.tmp") -or (Get-Item "$file.tmp").Length -eq 0) { Remove-Item "$file.tmp" -ErrorAction SilentlyContinue; throw "Sauvegarde vide ou échouée : abandon." }
  Move-Item "$file.tmp" $file
} else {
  $src = "apps\api\.data\pglite"
  if (-not (Test-Path $src)) { throw "Dossier $src introuvable : rien à sauvegarder (l'API a-t-elle déjà tourné ?)." }
  $file = Join-Path $Dossier "carnet-dev-$stamp.zip"
  Compress-Archive -Path "$src\*" -DestinationPath $file
}
Get-ChildItem $Dossier -Include "carnet-*.dump", "carnet-dev-*.zip" -Recurse | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$Jours) } | Remove-Item -Force
Write-Host "Sauvegarde écrite : $file"
