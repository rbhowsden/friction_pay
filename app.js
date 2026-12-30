(() => {
  "use strict";

  const STORAGE_KEY = "friction_pay_settings_v4";
  const LEGACY_STORAGE_KEY = "friction_pay_settings_v3";
  const WEEKDAYS_PER_YEAR = 260;

  // Quarterly vest schedule: Feb 20, May 20, Aug 20, Nov 20 (0-indexed months)
  const VEST_DATES = [
    { month: 1, day: 20 },
    { month: 4, day: 20 },
    { month: 7, day: 20 },
    { month: 10, day: 20 }
  ];

  const DEFAULT_SETTINGS = {
    salary: 100000,
    daysOffPerYear: 20, // 260 weekdays - 20 days off = 240 work days/year
    currency: "$",
    shiftStart: "09:00",
    shiftEnd: "17:00",
    includeRsu: false,
    rsuAnnualShares: 0,
    rsuPriceOverride: null, // null = use auto-updated RDDT price
    daysOffBeforeVest: 0,
    daysOffBeforeVestFor: null, // YYYY-MM-DD of vest date so it auto-resets after vest
    rsuModel: "cliff" // "cliff" | "ramp" | "flat"
  };

  const RAW_STOCK_URL = "https://raw.githubusercontent.com/rbhowsden/friction_pay/main/stock-price.json";

  let stockData = {
    symbol: "RDDT",
    price: 107.60,
    updatedAt: null,
    source: "Default",
    ...(typeof window !== "undefined" && window.FRICTION_STOCK_DATA ? window.FRICTION_STOCK_DATA : {})
  };

  const el = {
    statusDot: document.getElementById("statusDot"),
    modeBaseBtn: document.getElementById("modeBaseBtn"),
    modeTotalBtn: document.getElementById("modeTotalBtn"),

    tickerCurrency: document.getElementById("tickerCurrency"),
    tickerWhole: document.getElementById("tickerWhole"),
    tickerCents: document.getElementById("tickerCents"),
    tickerSubcents: document.getElementById("tickerSubcents"),

    progressBar: document.getElementById("progressBar"),
    progressFill: document.getElementById("progressFill"),
    shiftStartLabel: document.getElementById("shiftStartLabel"),
    shiftEndLabel: document.getElementById("shiftEndLabel"),
    statusSummary: document.getElementById("statusSummary"),

    rateDay: document.getElementById("rateDay"),
    rateHour: document.getElementById("rateHour"),
    rateMinute: document.getElementById("rateMinute"),
    rateSecond: document.getElementById("rateSecond"),

    vestStrip: document.getElementById("vestStrip"),
    nextVestDateLabel: document.getElementById("nextVestDateLabel"),
    vestDaysLeftLabel: document.getElementById("vestDaysLeftLabel"),
    vestSharesValueLabel: document.getElementById("vestSharesValueLabel"),
    vestDailyContributionLabel: document.getElementById("vestDailyContributionLabel"),

    openSettingsBtn: document.getElementById("openSettingsBtn"),
    closeSettingsBtn: document.getElementById("closeSettingsBtn"),
    settingsModal: document.getElementById("settingsModal"),
    settingsForm: document.getElementById("settingsForm"),
    salaryInput: document.getElementById("salaryInput"),
    currencySelect: document.getElementById("currencySelect"),
    daysOffYearInput: document.getElementById("daysOffYearInput"),
    shiftStartInput: document.getElementById("shiftStartInput"),
    shiftEndInput: document.getElementById("shiftEndInput"),
    dailyFormulaPreview: document.getElementById("dailyFormulaPreview"),

    rsuSharesInput: document.getElementById("rsuSharesInput"),
    rsuPriceOverrideInput: document.getElementById("rsuPriceOverrideInput"),
    daysOffVestInput: document.getElementById("daysOffVestInput"),
    rsuModelSelect: document.getElementById("rsuModelSelect"),
    rsuPreviewHint: document.getElementById("rsuPreviewHint"),
    resetDefaultsBtn: document.getElementById("resetDefaultsBtn")
  };

  let hasSavedSettings = false;
  let settings = loadSettings();
  let lastSecondTick = -1;

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        hasSavedSettings = true;
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      }

      const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacy) {
        hasSavedSettings = true;
        const parsed = JSON.parse(legacy);
        delete parsed.workdays;
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      // Ignore storage failures
    }
    return { ...DEFAULT_SETTINGS };
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage failures
    }
  }

  // ---------- Vest Schedule & Workday Math ----------

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function countWeekdaysInclusive(fromDate, toDate) {
    const start = startOfDay(fromDate);
    const end = startOfDay(toDate);
    if (end < start) return 0;

    let count = 0;
    const cursor = new Date(start);
    while (cursor <= end) {
      const day = cursor.getDay();
      if (day !== 0 && day !== 6) count++;
      cursor.setDate(cursor.getDate() + 1);
    }
    return count;
  }

  function toDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getWorkdaysPerYear(daysOff = settings.daysOffPerYear) {
    const off = Math.min(WEEKDAYS_PER_YEAR - 1, Math.max(0, Number(daysOff) || 0));
    return WEEKDAYS_PER_YEAR - off;
  }

  function getVestContext(now = new Date(), customDaysOffBeforeVest = null) {
    const today = startOfDay(now);
    const y = today.getFullYear();

    // Build candidate vest dates spanning previous year -> next year
    const candidates = [];
    for (let yr = y - 1; yr <= y + 1; yr++) {
      for (const v of VEST_DATES) {
        candidates.push(new Date(yr, v.month, v.day));
      }
    }

    let nextIdx = candidates.findIndex((d) => d >= today);
    if (nextIdx <= 0) nextIdx = 1;

    const nextVest = candidates[nextIdx];
    const prevVest = candidates[nextIdx - 1];
    const nextVestKey = toDateKey(nextVest);

    // Auto-reset quarterly days-off once a vest date has passed
    if (
      customDaysOffBeforeVest === null &&
      settings.daysOffBeforeVestFor &&
      settings.daysOffBeforeVestFor !== nextVestKey
    ) {
      settings.daysOffBeforeVest = 0;
      settings.daysOffBeforeVestFor = nextVestKey;
      saveSettings();
    }

    const dayAfterPrev = new Date(prevVest);
    dayAfterPrev.setDate(dayAfterPrev.getDate() + 1);

    const rawQuarterWeekdays = Math.max(1, countWeekdaysInclusive(dayAfterPrev, nextVest));
    const rawRemainingWeekdays = Math.max(1, countWeekdaysInclusive(today, nextVest));

    const daysOff = Math.max(
      0,
      Number(customDaysOffBeforeVest !== null ? customDaysOffBeforeVest : settings.daysOffBeforeVest) || 0
    );

    const remainingWorkdays = Math.max(1, rawRemainingWeekdays - daysOff);
    const totalQuarterWorkdays = Math.max(remainingWorkdays, rawQuarterWeekdays - daysOff);
    const currentDayIndex = Math.min(
      totalQuarterWorkdays,
      Math.max(1, totalQuarterWorkdays - remainingWorkdays + 1)
    );

    return {
      prevVest,
      nextVest,
      nextVestKey,
      rawRemainingWeekdays,
      totalQuarterWorkdays,
      remainingWorkdays,
      currentDayIndex
    };
  }

  function getEffectiveSharePrice() {
    if (Number.isFinite(settings.rsuPriceOverride) && settings.rsuPriceOverride > 0) {
      return settings.rsuPriceOverride;
    }
    return Math.max(0, Number(stockData.price) || 0);
  }

  function parseTimeToMinutes(hhmm) {
    const [h, m] = (hhmm || "09:00").split(":").map(Number);
    return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
  }

  function getShiftWindow(now = new Date()) {
    const startMins = parseTimeToMinutes(settings.shiftStart);
    const endMins = parseTimeToMinutes(settings.shiftEnd);

    const start = new Date(now);
    start.setHours(Math.floor(startMins / 60), startMins % 60, 0, 0);

    const end = new Date(now);
    end.setHours(Math.floor(endMins / 60), endMins % 60, 0, 0);

    if (end <= start) {
      if (now < end) {
        start.setDate(start.getDate() - 1);
      } else {
        end.setDate(end.getDate() + 1);
      }
    }

    const durationSec = Math.max(60, (end.getTime() - start.getTime()) / 1000);
    return { start, end, durationSec };
  }

  function getRates(now = new Date()) {
    const salary = Math.max(0, Number(settings.salary) || 0);
    const workdays = getWorkdaysPerYear();
    const { durationSec } = getShiftWindow(now);

    const basePerDay = salary / workdays;

    // RSU calculations
    const annualShares = Math.max(0, Number(settings.rsuAnnualShares) || 0);
    const quarterlyShares = annualShares / 4;
    const sharePrice = getEffectiveSharePrice();
    const quarterlyVestValue = quarterlyShares * sharePrice;
    const vest = getVestContext(now);

    let rsuPerDay = 0;
    if (quarterlyVestValue > 0) {
      if (settings.rsuModel === "flat") {
        rsuPerDay = (annualShares * sharePrice) / workdays;
      } else if (settings.rsuModel === "ramp") {
        const n = vest.totalQuarterWorkdays;
        const k = vest.currentDayIndex;
        const weightSum = (n * (n + 1)) / 2;
        rsuPerDay = quarterlyVestValue * (k / weightSum);
      } else {
        // Default: "cliff" (Vest-Cliff Gravity = Next Vest / Workdays Remaining)
        rsuPerDay = quarterlyVestValue / vest.remainingWorkdays;
      }
    }

    const activePerDay = settings.includeRsu ? basePerDay + rsuPerDay : basePerDay;
    const perSecond = activePerDay / durationSec;
    const perMinute = perSecond * 60;
    const perHour = perSecond * 3600;

    return {
      basePerDay,
      rsuPerDay,
      perDay: activePerDay,
      perHour,
      perMinute,
      perSecond,
      durationSec,
      quarterlyShares,
      sharePrice,
      quarterlyVestValue,
      vest
    };
  }

  // ---------- Formatting ----------

  function formatMoney(amount, decimals = 2) {
    return `${settings.currency}${amount.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    })}`;
  }

  function formatRemaining(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m left`;
    return `${mins}m left`;
  }

  function formatClock(date) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function formatVestDate(date) {
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function syncModeToggle() {
    el.modeBaseBtn.classList.toggle("is-active", !settings.includeRsu);
    el.modeBaseBtn.setAttribute("aria-pressed", String(!settings.includeRsu));
    el.modeTotalBtn.classList.toggle("is-active", settings.includeRsu);
    el.modeTotalBtn.setAttribute("aria-pressed", String(settings.includeRsu));
  }

  // ---------- Live Price Refresh (for hosted GitHub Pages) ----------

  async function refreshHostedStockPrice() {
    if (typeof fetch !== "function") return;
    const urls = typeof window !== "undefined" && window.location && window.location.protocol !== "file:"
      ? [`${RAW_STOCK_URL}?t=${Date.now()}`, `stock-price.json?t=${Date.now()}`]
      : [`${RAW_STOCK_URL}?t=${Date.now()}`];

    for (const url of urls) {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const fresh = await res.json();
        if (fresh && Number.isFinite(fresh.price) && fresh.price > 0) {
          stockData = { ...stockData, ...fresh };
          lastSecondTick = -1;
          return;
        }
      } catch {
        // Try next source silently
      }
    }
  }

  // ---------- Settings Modal ----------

  function updateModalPreviews() {
    const salary = Math.max(0, Number(el.salaryInput.value) || 0);
    const workdays = getWorkdaysPerYear(el.daysOffYearInput.value);
    const cur = el.currencySelect.value;
    const baseDaily = salary / workdays;
    el.dailyFormulaPreview.textContent = `${workdays}d · ${cur}${baseDaily.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}/d`;

    const annualShares = Math.max(0, Number(el.rsuSharesInput.value) || 0);
    const qShares = annualShares / 4;
    const overrideVal = el.rsuPriceOverrideInput.value.trim();
    const effectivePrice = overrideVal !== "" && Number(overrideVal) > 0
      ? Number(overrideVal)
      : Math.max(0, Number(stockData.price) || 0);
    const qVal = qShares * effectivePrice;

    const previewDaysOffVest = Math.max(0, Number(el.daysOffVestInput.value) || 0);
    const vest = getVestContext(new Date(), previewDaysOffVest);
    const cliffDaily = qVal / vest.remainingWorkdays;

    const updatedLabel = stockData.updatedAt
      ? ` (${new Date(stockData.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })})`
      : "";
    const priceTag = overrideVal !== "" && Number(overrideVal) > 0
      ? `Override $${effectivePrice.toFixed(2)}`
      : `Auto RDDT $${(Number(stockData.price) || 0).toFixed(2)}${updatedLabel}`;

    el.rsuPreviewHint.textContent = `${formatVestDate(vest.nextVest)}: ${vest.remainingWorkdays} workdays left · ${cur}${Math.round(cliffDaily).toLocaleString()}/d cliff · ${priceTag}`;
  }

  function openModal() {
    const vest = getVestContext(new Date());
    el.salaryInput.value = settings.salary;
    el.currencySelect.value = settings.currency;
    el.daysOffYearInput.value = settings.daysOffPerYear;
    el.shiftStartInput.value = settings.shiftStart;
    el.shiftEndInput.value = settings.shiftEnd;
    el.rsuSharesInput.value = settings.rsuAnnualShares;
    el.rsuPriceOverrideInput.value = settings.rsuPriceOverride ? settings.rsuPriceOverride : "";
    el.rsuPriceOverrideInput.placeholder = `Auto ($${(Number(stockData.price) || 0).toFixed(2)})`;
    el.daysOffVestInput.value = settings.daysOffBeforeVest || 0;
    el.daysOffVestInput.max = String(Math.max(0, vest.rawRemainingWeekdays - 1));
    el.rsuModelSelect.value = settings.rsuModel;
    updateModalPreviews();
    el.settingsModal.hidden = false;
    el.salaryInput.focus();
  }

  function closeModal() {
    el.settingsModal.hidden = true;
  }

  // ---------- Main Tick Loop ----------

  function tick() {
    const now = new Date();
    const { start, end, durationSec } = getShiftWindow(now);
    const rates = getRates(now);

    const nowMs = now.getTime();
    const startMs = start.getTime();
    const endMs = end.getTime();

    let status = "active";
    let earned = 0;
    let pct = 0;
    let remainingSec = durationSec;

    if (nowMs < startMs) {
      status = "pre";
      earned = 0;
      pct = 0;
    } else if (nowMs >= endMs) {
      status = "post";
      earned = rates.perDay;
      pct = 100;
      remainingSec = 0;
    } else {
      const elapsedSec = (nowMs - startMs) / 1000;
      earned = elapsedSec * rates.perSecond;
      pct = Math.min(100, (elapsedSec / durationSec) * 100);
      remainingSec = Math.max(0, (endMs - nowMs) / 1000);
    }

    // Smooth sub-cent ticker update
    const fixed = earned.toFixed(4);
    const [wholeRaw, fracRaw] = fixed.split(".");
    el.tickerCurrency.textContent = settings.currency;
    el.tickerWhole.textContent = Number(wholeRaw).toLocaleString();
    el.tickerCents.textContent = `.${fracRaw.slice(0, 2)}`;
    el.tickerSubcents.textContent = fracRaw.slice(2, 4);

    // 1-second cadence updates
    const sec = Math.floor(nowMs / 1000);
    if (sec !== lastSecondTick) {
      lastSecondTick = sec;

      el.statusDot.classList.toggle("is-idle", status !== "active");
      el.progressFill.style.width = `${pct.toFixed(2)}%`;
      el.progressBar.setAttribute("aria-valuenow", pct.toFixed(0));
      el.shiftStartLabel.textContent = settings.shiftStart;
      el.shiftEndLabel.textContent = settings.shiftEnd;

      if (status === "pre") {
        el.statusSummary.textContent = `Starts at ${settings.shiftStart} (now ${formatClock(now)})`;
      } else if (status === "post") {
        el.statusSummary.textContent = `100% · Day complete (now ${formatClock(now)})`;
      } else {
        el.statusSummary.textContent = `${pct.toFixed(1)}% · ${formatRemaining(remainingSec)}`;
      }

      el.rateDay.textContent = formatMoney(rates.perDay, 2);
      el.rateHour.textContent = formatMoney(rates.perHour, 2);
      el.rateMinute.textContent = formatMoney(rates.perMinute, 2);
      el.rateSecond.textContent = formatMoney(rates.perSecond, 4);

      // Update compact Next Vest strip
      const hasRsu = rates.quarterlyShares > 0;
      el.vestStrip.hidden = !hasRsu;
      if (hasRsu) {
        const dLeft = rates.vest.remainingWorkdays;
        const modelSuffix = settings.rsuModel === "cliff"
          ? "cliff"
          : settings.rsuModel === "ramp"
            ? "ramp"
            : "flat";
        el.nextVestDateLabel.textContent = formatVestDate(rates.vest.nextVest);
        el.vestDaysLeftLabel.textContent = dLeft === 1 ? "1 workday left" : `${dLeft} workdays left`;
        el.vestSharesValueLabel.textContent = `${rates.quarterlyShares.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${stockData.symbol} @ ${formatMoney(rates.sharePrice, 2)} (${formatMoney(rates.quarterlyVestValue, 0)})`;
        el.vestDailyContributionLabel.textContent = `+${formatMoney(rates.rsuPerDay, 0)}/day ${modelSuffix}`;
      }

      document.title = `${formatMoney(earned, 2)} · Friction Pay`;
    }
  }

  // ---------- Event Listeners ----------

  el.modeBaseBtn.addEventListener("click", () => {
    settings.includeRsu = false;
    saveSettings();
    syncModeToggle();
    lastSecondTick = -1;
    tick();
  });

  el.modeTotalBtn.addEventListener("click", () => {
    settings.includeRsu = true;
    saveSettings();
    syncModeToggle();
    lastSecondTick = -1;
    tick();
  });

  el.openSettingsBtn.addEventListener("click", openModal);
  el.closeSettingsBtn.addEventListener("click", closeModal);

  el.settingsModal.addEventListener("click", (e) => {
    if (e.target === el.settingsModal) closeModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.settingsModal.hidden) closeModal();
  });

  [
    el.salaryInput,
    el.daysOffYearInput,
    el.currencySelect,
    el.rsuSharesInput,
    el.rsuPriceOverrideInput,
    el.daysOffVestInput,
    el.rsuModelSelect
  ].forEach((input) => {
    input.addEventListener("input", updateModalPreviews);
    input.addEventListener("change", updateModalPreviews);
  });

  el.resetDefaultsBtn.addEventListener("click", () => {
    el.salaryInput.value = DEFAULT_SETTINGS.salary;
    el.currencySelect.value = DEFAULT_SETTINGS.currency;
    el.daysOffYearInput.value = DEFAULT_SETTINGS.daysOffPerYear;
    el.shiftStartInput.value = DEFAULT_SETTINGS.shiftStart;
    el.shiftEndInput.value = DEFAULT_SETTINGS.shiftEnd;
    el.rsuSharesInput.value = DEFAULT_SETTINGS.rsuAnnualShares;
    el.rsuPriceOverrideInput.value = "";
    el.daysOffVestInput.value = DEFAULT_SETTINGS.daysOffBeforeVest;
    el.rsuModelSelect.value = DEFAULT_SETTINGS.rsuModel;
    updateModalPreviews();
  });

  el.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const rawOverride = el.rsuPriceOverrideInput.value.trim();
    const parsedOverride = rawOverride !== "" ? Number(rawOverride) : null;
    const vest = getVestContext(new Date());

    const annualShares = Math.max(0, Number(el.rsuSharesInput.value) || 0);
    const shouldEnableRsu = annualShares > 0 && settings.rsuAnnualShares === 0 ? true : settings.includeRsu;

    settings = {
      ...settings,
      salary: Math.max(0, Number(el.salaryInput.value) || 0),
      daysOffPerYear: Math.min(WEEKDAYS_PER_YEAR - 1, Math.max(0, Number(el.daysOffYearInput.value) || 0)),
      currency: el.currencySelect.value || DEFAULT_SETTINGS.currency,
      shiftStart: el.shiftStartInput.value || DEFAULT_SETTINGS.shiftStart,
      shiftEnd: el.shiftEndInput.value || DEFAULT_SETTINGS.shiftEnd,
      includeRsu: shouldEnableRsu,
      rsuAnnualShares: annualShares,
      rsuPriceOverride: Number.isFinite(parsedOverride) && parsedOverride > 0 ? parsedOverride : null,
      daysOffBeforeVest: Math.min(Math.max(0, vest.rawRemainingWeekdays - 1), Math.max(0, Number(el.daysOffVestInput.value) || 0)),
      daysOffBeforeVestFor: vest.nextVestKey,
      rsuModel: el.rsuModelSelect.value || DEFAULT_SETTINGS.rsuModel
    };
    hasSavedSettings = true;
    saveSettings();
    syncModeToggle();
    lastSecondTick = -1;
    tick();
    closeModal();
  });

  // ---------- Boot ----------
  syncModeToggle();
  tick();
  setInterval(tick, 50);

  // Open Settings automatically for brand-new visitors with no saved preferences
  if (!hasSavedSettings) {
    openModal();
  }

  // Periodically check for updated stock-price.json when hosted on GitHub Pages
  refreshHostedStockPrice();
  setInterval(refreshHostedStockPrice, 30 * 60 * 1000);
})();
