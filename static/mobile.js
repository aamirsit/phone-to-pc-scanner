const els = {
  startButton: document.getElementById("startButton"),
  flipButton: document.getElementById("flipButton"),
  sendLastButton: document.getElementById("sendLastButton"),
  modeBadge: document.getElementById("modeBadge"),
  modeSwitch: document.getElementById("modeSwitch"),
  camera: document.getElementById("camera"),
  cameraState: document.getElementById("cameraState"),
  detectorState: document.getElementById("detectorState"),
  scanPreview: document.getElementById("scanPreview"),
  warningBox: document.getElementById("warningBox"),
  captureCanvas: document.getElementById("captureCanvas"),
  frame: document.getElementById("frame"),
  selectionLayer: document.getElementById("selectionLayer"),
  cameraWrap: document.querySelector(".camera-wrap"),
  manualModal: document.getElementById("manualModal"),
  manualResults: document.getElementById("manualResults"),
  manualClose: document.getElementById("manualClose"),
  manualHint: document.getElementById("manualHint"),
};

const state = {
  detector: null,
  stream: null,
  facingMode: "environment",
  scanMode: "auto",
  lastSent: "",
  lastSentAt: 0,
  lastSeen: "",
  choiceSignature: "",
  selectionRequired: false,
  manualSignature: "",
  manualOpen: false,
  frame: { x: 0.12, y: 0.14, w: 0.76, h: 0.72 },
};

const supportedFormats = [
  "qr_code",
  "code_128",
  "code_39",
  "code_93",
  "codabar",
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "itf",
  "pdf417",
  "aztec",
  "data_matrix",
];

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function renderFrame() {
  const { x, y, w, h } = state.frame;
  els.frame.style.left = `${x * 100}%`;
  els.frame.style.top = `${y * 100}%`;
  els.frame.style.width = `${w * 100}%`;
  els.frame.style.height = `${h * 100}%`;
  els.frame.style.right = "auto";
  els.frame.style.bottom = "auto";
}

function renderMode() {
  els.modeBadge.textContent = state.scanMode === "manual" ? "Manual send" : "Auto send";
  els.modeSwitch.querySelectorAll("[data-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.scanMode);
  });
}

function setStatus(cameraText, detectorText) {
  if (cameraText) {
    els.cameraState.textContent = cameraText;
  }
  if (detectorText) {
    els.detectorState.textContent = detectorText;
  }
}

function clearSelections() {
  state.choiceSignature = "";
  state.selectionRequired = false;
  els.selectionLayer.innerHTML = "";
}

function closeManualModal() {
  state.manualOpen = false;
  els.manualModal.classList.add("hidden");
  els.manualModal.setAttribute("aria-hidden", "true");
}

function openManualModal(codes) {
  const validCodes = codes.filter((code) => code.rawValue?.trim());
  state.manualSignature = makeChoiceSignature(validCodes);
  state.manualOpen = true;
  els.manualResults.innerHTML = "";
  els.manualHint.textContent =
    validCodes.length > 1
      ? "Multiple codes found. Use the Send button for the one you want."
      : "One code found. Press Send when you are ready.";

  validCodes.forEach((code, index) => {
    const item = document.createElement("div");
    item.className = "manual-item";

    const value = document.createElement("pre");
    value.textContent = code.rawValue.trim();

    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary-btn";
    button.textContent = `Send ${validCodes.length > 1 ? index + 1 : "code"}`;
    button.addEventListener("click", async () => {
      const raw = code.rawValue?.trim();
      if (!raw) {
        return;
      }
      state.lastSeen = raw;
      closeManualModal();
      setStatus("Picked", "Sending selected code");
      await sendScan(raw);
    });

    item.append(value, button);
    els.manualResults.appendChild(item);
  });

  els.manualModal.classList.remove("hidden");
  els.manualModal.setAttribute("aria-hidden", "false");
}

function makeChoiceSignature(codes) {
  return codes
    .map((code) => code.rawValue?.trim())
    .filter(Boolean)
    .sort()
    .join("|");
}

function renderSelections(codes) {
  els.selectionLayer.innerHTML = "";
  const validCodes = codes.filter((code) => code.rawValue?.trim() && code.boundingBox);
  const signature = makeChoiceSignature(validCodes);
  state.choiceSignature = signature;

  validCodes.forEach((code, index) => {
    const box = code.boundingBox;
    const choice = document.createElement("div");
    choice.className = "scan-target";
    choice.style.left = `${(box.x / els.captureCanvas.width) * 100}%`;
    choice.style.top = `${(box.y / els.captureCanvas.height) * 100}%`;
    choice.style.width = `${(box.width / els.captureCanvas.width) * 100}%`;
    choice.style.height = `${(box.height / els.captureCanvas.height) * 100}%`;

    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", `Send code ${index + 1}`);
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const raw = code.rawValue?.trim();
      if (!raw) {
        return;
      }
      state.lastSeen = raw;
      clearSelections();
      setStatus("Picked", "Sending selected code");
      await sendScan(raw);
    });

    const label = document.createElement("span");
    label.className = "scan-target-label";
    label.textContent = `Tap to send ${index + 1}`;

    choice.append(button, label);
    els.selectionLayer.appendChild(choice);
  });
}

function showWarning(message) {
  els.warningBox.textContent = message;
  els.warningBox.classList.remove("hidden");
}

function clearWarning() {
  els.warningBox.textContent = "";
  els.warningBox.classList.add("hidden");
}

function explainCameraError(error) {
  if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    return "This phone browser blocks camera access on plain HTTP. Open the secure HTTPS scanner URL from the PC page.";
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    return "Camera API is unavailable in this browser. Try Chrome or Edge on Android.";
  }

  switch (error?.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "Camera permission was denied. Allow camera access in the browser and try again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No camera was found on this device.";
    case "NotReadableError":
    case "TrackStartError":
      return "The camera is busy in another app. Close the other app and try again.";
    case "OverconstrainedError":
      return "The requested camera mode was not available. Try flipping the camera and retry.";
    default:
      return error?.message || "Unable to start the camera.";
  }
}

async function setupDetector() {
  if (!("BarcodeDetector" in window)) {
    setStatus("Unsupported", "BarcodeDetector not available");
    throw new Error("This phone browser does not support BarcodeDetector.");
  }

  const available = await BarcodeDetector.getSupportedFormats();
  const formats = supportedFormats.filter((item) => available.includes(item));
  state.detector = new BarcodeDetector({ formats: formats.length ? formats : available });
  setStatus("Ready", `${formats.length || available.length} formats supported`);
}

async function startCamera() {
  if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    throw new Error("Camera requires HTTPS on mobile browsers.");
  }

  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: state.facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
    audio: false,
  });
  state.stream = stream;
  els.camera.srcObject = stream;
  await els.camera.play();
  els.flipButton.disabled = false;
  setStatus("Camera live", els.detectorState.textContent);
  clearWarning();
  scanLoop();
}

async function sendScan(text) {
  const now = Date.now();
  if (text === state.lastSent && now - state.lastSentAt < 1800) {
    return;
  }

  state.lastSent = text;
  state.lastSentAt = now;
  els.sendLastButton.disabled = false;
  els.scanPreview.textContent = text;

  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, source: "mobile" }),
  });
  const data = await res.json();
  if (navigator.vibrate) {
    navigator.vibrate(120);
  }
  setStatus("Sent", data.typed ? "Typed on PC" : "Received by PC");
}

async function scanLoop() {
  if (!state.stream || !state.detector) {
    return;
  }

  const video = els.camera;
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    requestAnimationFrame(scanLoop);
    return;
  }

  const canvas = els.captureCanvas;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { x, y, w, h } = state.frame;
  const displayW = video.clientWidth;
  const displayH = video.clientHeight;
  const scale = Math.max(displayW / video.videoWidth, displayH / video.videoHeight);
  const visibleSourceW = displayW / scale;
  const visibleSourceH = displayH / scale;
  const offsetX = (video.videoWidth - visibleSourceW) / 2;
  const offsetY = (video.videoHeight - visibleSourceH) / 2;
  const cropX = Math.floor(offsetX + visibleSourceW * x);
  const cropY = Math.floor(offsetY + visibleSourceH * y);
  const cropW = Math.floor(visibleSourceW * w);
  const cropH = Math.floor(visibleSourceH * h);

  canvas.width = cropW;
  canvas.height = cropH;
  context.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  try {
    const barcodes = await state.detector.detect(canvas);
    if (barcodes.length) {
      const validCodes = barcodes.filter((code) => code.rawValue?.trim());
      if (state.scanMode === "manual") {
        clearSelections();
        const signature = makeChoiceSignature(validCodes);
        if (signature && signature !== state.manualSignature && !state.manualOpen) {
          els.scanPreview.textContent = validCodes
            .map((code, index) => `${index + 1}. ${code.rawValue.trim()}`)
            .join("\n");
          setStatus(
            validCodes.length > 1 ? "Multiple found" : "Code found",
            "Waiting for manual send"
          );
          openManualModal(validCodes);
        }
      } else if (validCodes.length > 1) {
        const signature = makeChoiceSignature(validCodes);
        state.selectionRequired = true;
        if (signature !== state.choiceSignature) {
          renderSelections(validCodes);
        }
        els.scanPreview.textContent = validCodes
          .map((code, index) => `${index + 1}. ${code.rawValue.trim()}`)
          .join("\n");
        setStatus("Multiple found", "Tap the code you want");
      } else {
        const raw = validCodes[0]?.rawValue?.trim();
        if (!raw) {
          clearSelections();
        } else if (state.selectionRequired) {
          els.scanPreview.textContent = raw;
          setStatus("Selection required", "Tap a code when multiple are in frame");
        } else {
          clearSelections();
        }

        if (raw && !state.selectionRequired && raw !== state.lastSeen) {
          state.lastSeen = raw;
          await sendScan(raw);
        }
      }
    } else {
      clearSelections();
      state.manualSignature = "";
      if (!state.manualOpen && state.scanMode === "manual") {
        setStatus("Camera live", "Waiting for scan");
      }
    }
  } catch (error) {
    setStatus("Camera live", "Detection retrying");
  }

  requestAnimationFrame(scanLoop);
}

function enableFrameResize() {
  let drag = null;

  const start = (event) => {
    const handle = event.target.dataset.handle;
    if (!handle) {
      return;
    }

    const rect = els.cameraWrap.getBoundingClientRect();
    drag = {
      handle,
      rect,
      startX: event.clientX,
      startY: event.clientY,
      frame: { ...state.frame },
    };
    event.target.setPointerCapture(event.pointerId);
  };

  const move = (event) => {
    if (!drag) {
      return;
    }

    const dx = (event.clientX - drag.startX) / drag.rect.width;
    const dy = (event.clientY - drag.startY) / drag.rect.height;
    let { x, y, w, h } = drag.frame;
    const minSize = 0.18;

    if (drag.handle.includes("l")) {
      x = clamp(drag.frame.x + dx, 0, drag.frame.x + drag.frame.w - minSize);
      w = drag.frame.w + (drag.frame.x - x);
    }
    if (drag.handle.includes("r")) {
      w = clamp(drag.frame.w + dx, minSize, 1 - drag.frame.x);
    }
    if (drag.handle.includes("t")) {
      y = clamp(drag.frame.y + dy, 0, drag.frame.y + drag.frame.h - minSize);
      h = drag.frame.h + (drag.frame.y - y);
    }
    if (drag.handle.includes("b")) {
      h = clamp(drag.frame.h + dy, minSize, 1 - drag.frame.y);
    }

    state.frame = {
      x: clamp(x, 0, 1 - minSize),
      y: clamp(y, 0, 1 - minSize),
      w: clamp(w, minSize, 1 - x),
      h: clamp(h, minSize, 1 - y),
    };
    renderFrame();
  };

  const stop = () => {
    drag = null;
  };

  els.frame.addEventListener("pointerdown", start);
  els.frame.addEventListener("pointermove", move);
  els.frame.addEventListener("pointerup", stop);
  els.frame.addEventListener("pointercancel", stop);
}

els.startButton.addEventListener("click", async () => {
  try {
    await setupDetector();
    await startCamera();
    els.startButton.disabled = true;
    els.startButton.textContent = "Camera started";
  } catch (error) {
    const message = explainCameraError(error);
    setStatus("Failed", error?.name || "Camera start failed");
    showWarning(message);
  }
});

els.flipButton.addEventListener("click", async () => {
  state.facingMode = state.facingMode === "environment" ? "user" : "environment";
  await startCamera();
});

els.sendLastButton.addEventListener("click", async () => {
  if (state.lastSent) {
    await sendScan(state.lastSent);
  }
});

els.modeSwitch.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mode]");
  if (!button) {
    return;
  }
  state.scanMode = button.dataset.mode;
  clearSelections();
  state.manualSignature = "";
  closeManualModal();
  renderMode();
  setStatus("Mode changed", state.scanMode === "manual" ? "Manual send active" : "Auto send active");
});

els.manualClose.addEventListener("click", () => {
  closeManualModal();
});

renderFrame();
enableFrameResize();
renderMode();

if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
  setStatus("HTTPS required", "Camera blocked on insecure page");
  showWarning("Open the secure HTTPS scanner URL from the PC page. Mobile browsers usually block the camera on plain HTTP.");
}
