# Sync docker-compose.yml between this PC and the home server over SSH/SCP.
#
#   .\sync-compose.ps1                 copy the repo's compose file to the server (old one is backed up)
#   .\sync-compose.ps1 -Restart        ...then pull the image and restart the stack
#   .\sync-compose.ps1 -Fetch          download the server's file to docker-compose.server.yml (repo file untouched)
#   .\sync-compose.ps1 -Recordings     copy the saved .wav recordings from the server to .\recordings
#
# Set Server and RemoteDir below (or pass them as parameters).
param(
    [string]$Server    = "user@192.168.x.x",         # ssh login for the home server
    [string]$RemoteDir = "my-own-alexa/docker",      # folder with docker-compose.yml, relative to the server home dir
    [switch]$Restart,
    [switch]$Fetch,
    [switch]$Recordings
)

$ErrorActionPreference = "Stop"
$local = Join-Path $PSScriptRoot "docker-compose.yml"

if ($Fetch) {
    $dest = Join-Path $PSScriptRoot "docker-compose.server.yml"
    scp "${Server}:${RemoteDir}/docker-compose.yml" $dest
    Write-Host "Saved server's file to $dest"
    return
}

if ($Recordings) {
    $dest = Join-Path $PSScriptRoot "recordings"
    New-Item -ItemType Directory -Force $dest | Out-Null
    scp "${Server}:${RemoteDir}/recordings/*.wav" $dest
    Write-Host "Recordings copied to $dest"
    return
}

# Back up the server's current file, make sure the recordings folder exists and is writable by the container.
ssh $Server "cd $RemoteDir && cp docker-compose.yml docker-compose.yml.bak; mkdir -p recordings && chmod 777 recordings"
scp $local "${Server}:${RemoteDir}/docker-compose.yml"
Write-Host "Compose file copied to ${Server}:${RemoteDir}"

if ($Restart) {
    ssh $Server "cd $RemoteDir && docker compose pull && docker compose up -d"
}
