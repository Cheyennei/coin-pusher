param([ValidateRange(1024, 65535)][int]$Port = 8767)

$ErrorActionPreference = 'Stop'
$address = "http://127.0.0.1:$Port/"
$client = [System.Net.Sockets.TcpClient]::new()
try {
    $probe = $client.ConnectAsync('127.0.0.1', $Port)
    $listening = $probe.Wait(450) -and $client.Connected
} catch {
    $listening = $false
} finally {
    $client.Dispose()
}
if ($listening) {
    $response = Invoke-WebRequest -UseBasicParsing -NoProxy -Uri $address -TimeoutSec 2
    if ($response.Content -notlike '*星光游戏厅 · 管理后台*') { throw "本机端口 $Port 已被其他服务占用。" }
    Start-Process $address
    return
}

$tunnel = Start-Process -FilePath 'ssh' -ArgumentList @(
    '-NT', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
    '-L', "127.0.0.1:${Port}:/var/lib/coin-pusher/admin.sock", 'aliyun-coin'
) -WindowStyle Hidden -PassThru
for ($attempt = 0; $attempt -lt 15; $attempt++) {
    if ($tunnel.HasExited) { throw 'SSH 隧道未建立。请检查 aliyun-coin 的连接。' }
    try {
        $response = Invoke-WebRequest -UseBasicParsing -NoProxy -Uri $address -TimeoutSec 2
        if ($response.Content -like '*星光游戏厅 · 管理后台*') {
            Start-Process $address
            return
        }
    } catch {
        Start-Sleep -Milliseconds 250
    }
}
Stop-Process -InputObject $tunnel
throw '管理页面暂时无法连接。'
