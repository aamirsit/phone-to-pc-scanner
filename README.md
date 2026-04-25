# Local Scan Bridge

Scan QR codes or barcodes on your phone and send the decoded text to the active textbox on your Windows PC, then optionally press Enter.

## What it does

- Runs locally on your PC
- Opens a scanner page on your phone
- Detects QR and common barcode formats in the browser
- Lets you resize the scan frame by dragging the frame corners
- Pastes the scanned text into the currently focused Windows textbox
- Can automatically press Enter after pasting

## Requirements

- Windows PC
- Phone and PC on the same local network
- A modern Chromium-based mobile browser for best scanning support
- Python 3 on the PC

## Run

```powershell
& "C:\Users\asitp\AppData\Local\Python\bin\python.exe" .\server.py
```

Then open:

- PC page: `http://127.0.0.1:8765/`
- Phone page: the LAN URL shown in the terminal, like `http://192.168.x.x:8765/mobile`

## Camera fix for phone

Most phone browsers do not allow camera access on plain `http://` LAN pages. For mobile scanning, create a local certificate once and use the secure scanner URL:

```powershell
.\create-local-cert.ps1
& "C:\Users\asitp\AppData\Local\Python\bin\python.exe" .\server.py
```

After that, the server will also print a secure URL like `https://192.168.x.x:8766/mobile`.

On the phone:

1. Open the secure `https://...:8766/mobile` URL.
2. Accept the local certificate warning if your browser shows one.
3. Tap `Start camera`.

## Use

1. Start the server on the PC.
2. On the PC, click into the textbox of the app or website where you want the scan text to go.
3. On the phone, open the mobile URL and tap `Start camera`.
4. Choose `Auto send` or `Manual send` on the phone.
5. Resize the scan box by dragging its corners if needed.
6. Scan the code. In manual mode, a popup appears and you can press the matching `Send` button for the code you want.

## Notes

- The Windows target window must already be focused on the PC before you scan.
- The typing bridge uses clipboard paste plus Enter, which is more reliable than raw key-by-key typing for mixed barcode content.
- If the phone browser does not support `BarcodeDetector`, switch to Chrome or Edge on Android.
- If the phone page says HTTPS is required, use the secure scanner URL from the desktop page instead of the plain HTTP URL.
