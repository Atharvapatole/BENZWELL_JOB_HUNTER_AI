chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "BENZWELL_AUTOFILL") return;

  // Detect CAPTCHA / bot checks and refuse automated bypass
  const hasCaptcha = Boolean(
    document.querySelector(
      'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha'
    )
  );

  if (hasCaptcha) {
    sendResponse({ captchaDetected: true, filledCount: 0 });
    return;
  }

  const profile = message.profile || {};
  const fullName = String(profile.full_name || "").trim();
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest.join(" ");

  const fieldMappings = [
    { selectors: ['input[name="first_name"]', '#first_name', 'input[autocomplete="given-name"]'], value: firstName },
    { selectors: ['input[name="last_name"]', '#last_name', 'input[autocomplete="family-name"]'], value: lastName },
    { selectors: ['input[name="name"]', 'input[placeholder*="Full name" i]'], value: fullName },
    { selectors: ['input[type="email"]', 'input[name*="email" i]', '#email'], value: profile.email || "" },
    { selectors: ['input[type="tel"]', 'input[name*="phone" i]', '#phone'], value: profile.phone || "" },
    { selectors: ['textarea[name*="cover" i]', 'textarea[name*="comments" i]'], value: message.coverLetter || "" },
  ];

  let filledCount = 0;
  for (const map of fieldMappings) {
    if (!map.value) continue;
    for (const sel of map.selectors) {
      const el = document.querySelector(sel);
      if (el && !el.value) {
        el.focus();
        el.value = map.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        filledCount++;
        break;
      }
    }
  }

  sendResponse({ captchaDetected: false, filledCount });
});
