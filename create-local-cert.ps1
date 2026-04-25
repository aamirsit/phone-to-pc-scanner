$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$certDir = Join-Path $projectRoot "certs"
$openssl = "C:\xampp\apache\bin\openssl.exe"

if (-not (Test-Path $openssl)) {
  throw "OpenSSL was not found at $openssl"
}

New-Item -ItemType Directory -Force -Path $certDir | Out-Null

$udp = New-Object System.Net.Sockets.UdpClient
try {
  $udp.Connect("8.8.8.8", 80)
  $ip = ($udp.Client.LocalEndPoint).Address.IPAddressToString
} finally {
  $udp.Close()
}

if (-not $ip) {
  throw "Could not detect a local IPv4 address."
}

$configPath = Join-Path $certDir "openssl-san.cnf"
$certPath = Join-Path $certDir "cert.pem"
$keyPath = Join-Path $certDir "key.pem"

$config = @"
[req]
default_bits = 2048
prompt = no
default_md = sha256
x509_extensions = v3_req
distinguished_name = dn

[dn]
C = ZA
ST = Local
L = Local
O = Local Scan Bridge
OU = Dev
CN = $ip

[v3_req]
subjectAltName = @alt_names

[alt_names]
IP.1 = $ip
DNS.1 = localhost
DNS.2 = $(hostname)
"@

Set-Content -Path $configPath -Value $config -Encoding ascii

& $openssl req -x509 -nodes -days 3650 -newkey rsa:2048 -keyout $keyPath -out $certPath -config $configPath

Write-Output "Created:"
Write-Output "  $certPath"
Write-Output "  $keyPath"
Write-Output ""
Write-Output "Now run:"
Write-Output "  & ""C:\Users\asitp\AppData\Local\Python\bin\python.exe"" .\server.py"
