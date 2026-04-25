const stateEls = {
  desktopUrl: document.getElementById("desktopUrl"),
  mobileUrl: document.getElementById("mobileUrl"),
  secureMobileUrl: document.getElementById("secureMobileUrl"),
  secureLinkCard: document.getElementById("secureLinkCard"),
  autoType: document.getElementById("autoType"),
  autoEnter: document.getElementById("autoEnter"),
  bridgeStatus: document.getElementById("bridgeStatus"),
  lastScan: document.getElementById("lastScan"),
  lastMeta: document.getElementById("lastMeta"),
  historyList: document.getElementById("historyList"),
  scanCount: document.getElementById("scanCount"),
};

async function loadInfo() {
  const res = await fetch("/api/info");
  const info = await res.json();
  stateEls.desktopUrl.textContent = info.desktop_url;
  stateEls.desktopUrl.href = info.desktop_url;
  stateEls.mobileUrl.textContent = info.mobile_url;
  stateEls.mobileUrl.href = info.mobile_url;
  if (info.secure_mobile_url) {
    stateEls.secureLinkCard.hidden = false;
    stateEls.secureMobileUrl.textContent = info.secure_mobile_url;
    stateEls.secureMobileUrl.href = info.secure_mobile_url;
  }
}

async function loadState() {
  const res = await fetch("/api/state");
  renderState(await res.json());
}

async function saveConfig() {
  const res = await fetch("/api/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auto_type: stateEls.autoType.checked,
      auto_enter: stateEls.autoEnter.checked,
    }),
  });
  renderState(await res.json());
}

function renderState(state) {
  stateEls.autoType.checked = state.auto_type;
  stateEls.autoEnter.checked = state.auto_enter;
  stateEls.bridgeStatus.textContent = state.auto_type ? "Typing enabled" : "View only";
  stateEls.lastScan.textContent = state.last_scan || "No scans yet.";
  stateEls.lastMeta.textContent = state.last_scan
    ? `Last received at ${state.last_scan_at}`
    : "Waiting for your first scan.";
  stateEls.scanCount.textContent = `${state.scan_count} total`;

  stateEls.historyList.innerHTML = "";
  const items = state.history || [];
  if (!items.length) {
    const li = document.createElement("li");
    li.innerHTML = "<span>No history yet.</span>";
    stateEls.historyList.appendChild(li);
    return;
  }

  for (const item of items) {
    const li = document.createElement("li");
    const strong = document.createElement("strong");
    strong.textContent = item.text;
    const meta = document.createElement("span");
    meta.textContent = `${item.at} from ${item.source}`;
    li.append(strong, meta);
    stateEls.historyList.appendChild(li);
  }
}

function connectEvents() {
  const source = new EventSource("/api/events");
  source.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === "state") {
      renderState(data.payload);
      return;
    }

    if (data.type === "scan") {
      renderState(data.payload.state);
      const { typed, error } = data.payload;
      stateEls.bridgeStatus.textContent = error
        ? `Typing error`
        : typed
          ? "Typed and sent"
          : "Received only";
    }

    if (data.type === "config") {
      renderState(data.payload);
    }
  };
}

stateEls.autoType.addEventListener("change", saveConfig);
stateEls.autoEnter.addEventListener("change", saveConfig);

loadInfo();
loadState();
connectEvents();
