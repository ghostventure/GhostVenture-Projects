[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateScript({ Test-Path -LiteralPath $_ -PathType Container })]
    [string]$StagingDirectory,

    [Parameter(Mandatory = $true)]
    [string]$OutputZip,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Fa-f0-9]{40}$')]
    [string]$CertificateThumbprint,

    [string]$TimestampServer = 'http://timestamp.digicert.com'
)

$ErrorActionPreference = 'Stop'
$stagingPath = (Resolve-Path -LiteralPath $StagingDirectory).Path
$certificatePath = "Cert:\CurrentUser\My\$CertificateThumbprint"
$certificate = Get-Item -LiteralPath $certificatePath
if (-not $certificate.HasPrivateKey) {
    throw "The signing certificate does not have an accessible private key: $CertificateThumbprint"
}

$nativeFiles = @(Get-ChildItem -LiteralPath $stagingPath -File -Recurse | Where-Object {
    $_.Extension -in @('.exe', '.dll', '.pyd', '.ps1')
})
if (-not ($nativeFiles | Where-Object { $_.Extension -eq '.exe' })) {
    throw "No executable was found under the staging directory: $stagingPath"
}

foreach ($file in $nativeFiles) {
    $signature = Set-AuthenticodeSignature `
        -FilePath $file.FullName `
        -Certificate $certificate `
        -TimestampServer $TimestampServer `
        -HashAlgorithm SHA256
    if ($signature.Status -ne 'Valid' -or
        $signature.SignerCertificate.Thumbprint -ne $certificate.Thumbprint -or
        -not $signature.TimeStamperCertificate) {
        throw "Authenticode signing or verification failed for $($file.FullName): $($signature.Status)"
    }
}

$outputPath = [IO.Path]::GetFullPath($OutputZip)
$outputDirectory = Split-Path -Parent $outputPath
if ($outputDirectory) { New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null }
if (Test-Path -LiteralPath $outputPath) { Remove-Item -LiteralPath $outputPath -Force }
Compress-Archive -Path (Join-Path $stagingPath '*') -DestinationPath $outputPath -CompressionLevel Optimal

Write-Output "Signed $($nativeFiles.Count) Windows executable/library files."
Write-Output "Release archive: $outputPath"
Write-Output "SHA-256: $((Get-FileHash -LiteralPath $outputPath -Algorithm SHA256).Hash)"
