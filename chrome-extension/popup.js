const appUrlInput = document.getElementById("appUrl");
const loadBtn = document.getElementById("loadBtn");
const appSelect = document.getElementById("appSelect");
const fillBtn = document.getElementById("fillBtn");
const confirmBtn = document.getElementById("confirmBtn");
const statusBox = document.getElementById("statusBox");

let cachedApps = [];
let cachedProfile = null;

chrome.storage.local.get(["benzwellAppUrl"], (res) => {
  if (res.benzwellAppUrl) appUrlInput.value = res.benzwellAppUrl;
});

function setStatus(text) {
  statusBox.textContent = text;
}

loadBtn.addEventListener("click", async () => {
  const baseUrl = appUrlInput.value.replace(/\/$/, "");
  chrome.storage.local.set({ benzwellAppUrl: baseUrl });
  setStatus("Syncing with BENZWELL AI...");

  try {
    const [appsRes, onboardingRes] = await Promise.all([
      fetch(`${baseUrl}/api/applications`, { credentials: "include" }),
      fetch(`${baseUrl}/api/onboarding`, { credentials: "include" }),
    ]);

    if (!appsRes.ok || !onboardingRes.ok) {
      setStatus("Please sign in to your BENZWELL AI dashboard in this browser first.");
      return;
    }

    const appsJson = await appsRes.json();
    const obJson = await onboardingRes.json();

    cachedApps = (appsJson.applications || []).filter((a) => a.application_status !== "Applied");
    cachedProfile = obJson.resume?.structured_resume || {
      full_name: obJson.profile?.full_name || "",
      email: obJson.profile?.email || "",
      phone: obJson.profile?.mobile || "",
    };

    appSelect.innerHTML = "";
    if (cachedApps.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No pending prepared applications";
      appSelect.appendChild(opt);
      setStatus("Connected! Prepare an application from Find Jobs first.");
      return;
    }

    for (const app of cachedApps) {
      const opt = document.createElement("option");
      opt.value = app.id;
      opt.textContent = `${app.job?.company || "Company"} — ${app.job?.title || "Role"} (${app.application_status})`;
      appSelect.appendChild(opt);
    }
    setStatus(`Synced ${cachedApps.length} pending application(s). Review fields before submitting.`);
  } catch (err) {
    setStatus(`Sync error: ${err.message}`);
  }
});

fillBtn.addEventListener("click", async () => {
  const selectedId = appSelect.value;
  const app = cachedApps.find((a) => a.id === selectedId);
  if (!app || !cachedProfile) {
    setStatus("Select a synced application first.");
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  chrome.tabs.sendMessage(
    tab.id,
    {
      type: "BENZWELL_AUTOFILL",
      profile: cachedProfile,
      coverLetter: app.cover_letter || "",
    },
    (response) => {
      if (chrome.runtime.lastError) {
        setStatus("Open a supported Greenhouse or Lever application page to autofill.");
        return;
      }
      if (response?.captchaDetected) {
        setStatus("CAPTCHA detected! Please solve it manually before submitting.");
        return;
      }
      setStatus(
        `Filled ${response?.filledCount || 0} field(s). Please review legal/eligibility questions and submit manually.`
      );
    }
  );
});

confirmBtn.addEventListener("click", async () => {
  const selectedId = appSelect.value;
  if (!selectedId) return;
  const baseUrl = appUrlInput.value.replace(/\/$/, "");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  const res = await fetch(`${baseUrl}/api/applications/${selectedId}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "mark_applied",
      submission_reference: `EXT-${Date.now()}`,
      confirmation_data: {
        submittedVia: "chrome_extension_mv3",
        pageUrl: tab?.url || "",
      },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    setStatus(data.error || "Could not record submission.");
    return;
  }
  setStatus("Application recorded as Applied in BENZWELL AI!");
});
