<#
 Restauration d'une sauvegarde (Windows / PowerShell). ATTENTION : remplace les données actuelles.
   .\scripts\restore.ps1 .\backups\carnet-dev-20261121-120000.zip     # base de développement (API arrêtée)
   .\scripts\restore.ps1 .\backups\carnet-20261121-021500.dump -Docker # base PostgreSQL du docker-compose.prod.yml
 Avant de remplacer, la base actuelle est mise de côté (dossier .avant-restauration-*), pour pouvoir revenir en arrière.
#>
param([Parameter(Mandatory = $true)][string]$Fichier, [switch]$Docker)
$ErrorActionPreference = "Stop"
if (-not (Test-Path $Fichier)) { throw "Fichier introuvable : $Fichier" }
if ((Read-Host "Remplacer la base actuelle par $Fichier ? Tapez OUI") -ne "OUI") { Write-Host "Annulé."; exit 1 }
if ($Docker) {
  $compose = @("compose", "-f", "docker-compose.prod.yml", "--env-file", ".env.prod")
  docker @compose stop api
  cmd /c "docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T db pg_restore -U carnet -d carnet --clean --if-exists --no-owner < `"$Fichier`""
  if ($LASTEXITCODE -ne 0) { throw "pg_restore a échoué (code $LASTEXITCODE). L'API reste arrêtée." }
  docker @compose start api
} else {
  $dst = "apps\api\.data\pglite"
  if (Test-Path $dst) { Move-Item $dst ("apps\api\.data\.avant-restauration-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Expand-Archive -Path $Fichier -DestinationPath $dst
}
Write-Host "Restauration terminée. Relancez l'API et vérifiez vos données."
