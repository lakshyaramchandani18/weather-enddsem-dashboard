const ISS_NOW_API = "http://api.open-notify.org/iss-now.json";
const PEOPLE_IN_SPACE_API = "http://api.open-notify.org/astros.json";
const REVERSE_GEOCODE_API = "https://nominatim.openstreetmap.org/reverse";
const HF_MODEL_URL =
  "https://api-inference.huggingface.co/models/mistralai/Mistral-7B-Instruct-v0.2";

const MAX_TRACKED_POSITIONS = 15;
const MAX_SPEED_SAMPLES = 30;
const REFRESH_INTERVAL_MS = 15000;
const OPEN_NOTIFY_PROXY = "https://api.allorigins.win/raw?url=";
const NEWS_CACHE_TTL_MS = 15 * 60 * 1000;
const NEWS_CATEGORIES = ["technology", "world"];
const NEWS_LIMIT_PER_CATEGORY = 5;
const NEWS_API_BASES = ["https://newsdata.io/api/1/latest", "https://newsdata.io/api/1/news"];
const CHAT_HISTORY_LIMIT = 30;

const latLngText = document.getElementById("latLngText");
const speedText = document.getElementById("speedText");
const locationNameText = document.getElementById("locationNameText");
const positionsTrackedText = document.getElementById("positionsTrackedText");
const statusText = document.getElementById("statusText");
const manualRefreshBtn = document.getElementById("manualRefreshBtn");
const totalPeopleText = document.getElementById("totalPeopleText");
const astronautList = document.getElementById("astronautList");
const themeToggleBtn = document.getElementById("themeToggleBtn");

const newsApiKeyInput = document.getElementById("newsApiKeyInput");
const saveNewsApiKeyBtn = document.getElementById("saveNewsApiKeyBtn");
const newsSearchInput = document.getElementById("newsSearchInput");
const newsSortSelect = document.getElementById("newsSortSelect");
const newsRefreshButtons = document.querySelectorAll(".refresh-news-btn");
const newsRetryButtons = document.querySelectorAll(".retry-news-btn");

const chatToggleBtn = document.getElementById("chatToggleBtn");
const chatWindow = document.getElementById("chatWindow");
const closeChatBtn = document.getElementById("closeChatBtn");
const clearChatBtn = document.getElementById("clearChatBtn");
const chatMessages = document.getElementById("chatMessages");
const chatTyping = document.getElementById("chatTyping");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const hfTokenInput = document.getElementById("hfTokenInput");
const saveHfTokenBtn = document.getElementById("saveHfTokenBtn");
const toastContainer = document.getElementById("toastContainer");

const map = L.map("map", { worldCopyJump: true }).setView([0, 0], 2);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 8,
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

const issIcon = L.icon({
  iconUrl:
    "https://upload.wikimedia.org/wikipedia/commons/d/d0/International_Space_Station.svg",
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

const issMarker = L.marker([0, 0], { icon: issIcon }).addTo(map);
const trajectoryLine = L.polyline([], { color: "#f97316", weight: 3 }).addTo(map);

const trackedPositions = [];
const speedSamples = [];
let currentIssSpeed = null;
let currentIssLocationName = "Unknown location";
let isFetching = false;
let lastReverseGeocodeController = null;
let activeNewsApiKey = loadNewsApiKey();
let activeHfToken = loadHfToken();
let selectedNewsCategoryFilter = null;
const newsByCategory = { technology: [], world: [] };
let speedChart = null;
let newsDistributionChart = null;
let chatHistory = loadChatHistory();

initTheme();
initCharts();
initChatUI();
renderAllNews();
renderChatMessages();
refreshIssData();
fetchPeopleInSpace();
refreshAllNews();
setInterval(() => refreshIssData(), REFRESH_INTERVAL_MS);
setInterval(fetchPeopleInSpace, REFRESH_INTERVAL_MS * 2);

manualRefreshBtn.addEventListener("click", () => {
  refreshIssData("manual");
  fetchPeopleInSpace();
});

newsRefreshButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const category = button.getAttribute("data-category");
    if (category) {
      loadCategoryNews(category, { forceRefresh: true });
      notify(`Refreshing ${category} news...`);
    }
  });
});

newsRetryButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const category = button.getAttribute("data-category");
    if (category) {
      loadCategoryNews(category, { forceRefresh: true });
    }
  });
});

newsSearchInput.addEventListener("input", renderAllNews);
newsSortSelect.addEventListener("change", renderAllNews);

saveNewsApiKeyBtn.addEventListener("click", () => {
  const key = newsApiKeyInput.value.trim();
  if (!key) {
    NEWS_CATEGORIES.forEach((category) => setNewsError(category, "Please enter a valid API key."));
    return;
  }
  localStorage.setItem("NEWS_API_KEY", key);
  activeNewsApiKey = key;
  notify("News API key saved");
  refreshAllNews({ forceRefresh: true });
});

saveHfTokenBtn.addEventListener("click", () => {
  const token = hfTokenInput.value.trim();
  if (!token) {
    notify("Please enter a valid Hugging Face token", true);
    return;
  }
  localStorage.setItem("HF_TOKEN", token);
  activeHfToken = token;
  notify("Hugging Face token saved");
});

themeToggleBtn.addEventListener("click", () => {
  document.body.classList.toggle("light");
  localStorage.setItem("theme", document.body.classList.contains("light") ? "light" : "dark");
  notify("Theme updated");
});

function initTheme() {
  const theme = localStorage.getItem("theme") || "dark";
  if (theme === "light") {
    document.body.classList.add("light");
  }
  newsApiKeyInput.value = activeNewsApiKey;
  hfTokenInput.value = activeHfToken;
}

function initCharts() {
  speedChart = new Chart(document.getElementById("issSpeedChart"), {
    type: "line",
    data: { labels: [], datasets: [{ label: "ISS Speed (km/h)", data: [], borderColor: "#38bdf8" }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { title: { display: true, text: "km/h" } } },
      plugins: { tooltip: { enabled: true } },
    },
  });

  newsDistributionChart = new Chart(document.getElementById("newsDistributionChart"), {
    type: "doughnut",
    data: {
      labels: NEWS_CATEGORIES,
      datasets: [{ data: [0, 0], backgroundColor: ["#3b82f6", "#f59e0b"] }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_, elements) => {
        if (!elements.length) {
          selectedNewsCategoryFilter = null;
        } else {
          const idx = elements[0].index;
          selectedNewsCategoryFilter = NEWS_CATEGORIES[idx];
        }
        renderAllNews();
      },
    },
  });
}

function updateSpeedChart() {
  speedChart.data.labels = speedSamples.map((sample) =>
    new Date(sample.timestamp * 1000).toLocaleTimeString(),
  );
  speedChart.data.datasets[0].data = speedSamples.map((sample) => sample.speed);
  speedChart.update();
}

function updateNewsDistributionChart() {
  newsDistributionChart.data.datasets[0].data = NEWS_CATEGORIES.map(
    (category) => newsByCategory[category].length,
  );
  newsDistributionChart.update();
}

function addSkeletons(category) {
  const listEl = document.getElementById(`news-list-${category}`);
  if (!listEl) return;
  listEl.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
}

function notify(message, isError = false) {
  const toast = document.createElement("div");
  toast.className = isError ? "toast error" : "toast";
  toast.textContent = message;
  toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
}

function toRad(deg) {
  return deg * (Math.PI / 180);
}

function calculateSpeed(pos1, pos2, timeDiffSeconds) {
  if (!timeDiffSeconds || timeDiffSeconds <= 0) return 0;
  const R = 6371;
  const dLat = toRad(pos2.lat - pos1.lat);
  const dLon = toRad(pos2.lng - pos1.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(pos1.lat)) *
      Math.cos(toRad(pos2.lat)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distance = R * c;
  return (distance / timeDiffSeconds) * 3600;
}

function getPlaceNameFromReverseGeocode(data) {
  if (!data || !data.address) return data?.display_name || "Unknown location";
  const addr = data.address;
  const bestName =
    addr.city || addr.town || addr.village || addr.hamlet || addr.county || addr.state || addr.country;
  if (bestName) return addr.country && bestName !== addr.country ? `${bestName}, ${addr.country}` : bestName;
  return addr.ocean || data.display_name || "Unknown location";
}

async function reverseGeocode(lat, lng) {
  if (lastReverseGeocodeController) lastReverseGeocodeController.abort();
  lastReverseGeocodeController = new AbortController();
  try {
    const url = `${REVERSE_GEOCODE_API}?format=jsonv2&lat=${lat}&lon=${lng}&zoom=5`;
    const response = await fetch(url, {
      signal: lastReverseGeocodeController.signal,
      headers: { "Accept-Language": "en" },
    });
    if (!response.ok) throw new Error("Reverse geocoding request failed.");
    const data = await response.json();
    const place = getPlaceNameFromReverseGeocode(data);
    currentIssLocationName = place || "Unknown location";
    locationNameText.textContent = currentIssLocationName;
  } catch (error) {
    if (error.name !== "AbortError") locationNameText.textContent = "Location lookup unavailable";
  }
}

function updateMapAndStats(position) {
  trackedPositions.push(position);
  if (trackedPositions.length > MAX_TRACKED_POSITIONS) trackedPositions.shift();
  positionsTrackedText.textContent = String(trackedPositions.length);
  latLngText.textContent = `${position.lat.toFixed(4)}, ${position.lng.toFixed(4)}`;

  issMarker.setLatLng([position.lat, position.lng]);
  issMarker.bindTooltip(
    `Lat: ${position.lat.toFixed(2)} | Lng: ${position.lng.toFixed(2)} | Speed: ${
      currentIssSpeed ? currentIssSpeed.toFixed(2) : "..."
    } km/h`,
  );
  trajectoryLine.setLatLngs(trackedPositions.map((p) => [p.lat, p.lng]));
  map.panTo([position.lat, position.lng], { animate: true, duration: 0.7 });

  if (trackedPositions.length >= 2) {
    const prev = trackedPositions[trackedPositions.length - 2];
    const speed = calculateSpeed(prev, position, position.timestamp - prev.timestamp);
    currentIssSpeed = speed;
    speedText.textContent = `${speed.toFixed(2)} km/h`;
    speedSamples.push({ speed, timestamp: position.timestamp });
    if (speedSamples.length > MAX_SPEED_SAMPLES) speedSamples.shift();
    updateSpeedChart();
  } else {
    speedText.textContent = "Calculating...";
  }
}

async function fetchIssPosition() {
  const payload = await fetchJsonWithFallback(ISS_NOW_API);
  if (payload.message !== "success") throw new Error("ISS API status not success");
  return {
    lat: Number(payload.iss_position.latitude),
    lng: Number(payload.iss_position.longitude),
    timestamp: Number(payload.timestamp),
  };
}

async function fetchJsonWithFallback(url) {
  try {
    const directResponse = await fetch(url);
    if (!directResponse.ok) throw new Error("Direct request failed.");
    return await directResponse.json();
  } catch {
    const proxyResponse = await fetch(`${OPEN_NOTIFY_PROXY}${encodeURIComponent(url)}`);
    if (!proxyResponse.ok) throw new Error("Proxy request failed.");
    return await proxyResponse.json();
  }
}

async function fetchPeopleInSpace() {
  try {
    const data = await fetchJsonWithFallback(PEOPLE_IN_SPACE_API);
    const people = Array.isArray(data.people) ? data.people : [];
    totalPeopleText.textContent = String(data.number ?? people.length ?? 0);
    astronautList.innerHTML = people.length
      ? people.map((person) => `<li>${person.name} (${person.craft || "Unknown craft"})</li>`).join("")
      : "<li>No names available</li>";
  } catch {
    totalPeopleText.textContent = "Unavailable";
    astronautList.innerHTML = "<li>Could not fetch astronaut list</li>";
  }
}

async function refreshIssData(trigger = "auto") {
  if (isFetching) return;
  isFetching = true;
  statusText.textContent =
    trigger === "manual" ? "Manual refresh in progress..." : "Auto-refresh in progress...";
  try {
    const position = await fetchIssPosition();
    updateMapAndStats(position);
    statusText.textContent = `Last updated: ${new Date().toLocaleTimeString()}`;
    reverseGeocode(position.lat, position.lng);
  } catch {
    statusText.textContent = "ISS fetch failed. Retrying automatically...";
  } finally {
    isFetching = false;
  }
}

function loadNewsApiKey() {
  return localStorage.getItem("NEWS_API_KEY") || window.VITE_NEWS_API_KEY || "";
}

function setNewsLoading(category, isLoading) {
  const loadingEl = document.getElementById(`loading-${category}`);
  if (loadingEl) loadingEl.style.display = isLoading ? "block" : "none";
  if (isLoading) addSkeletons(category);
}

function setNewsError(category, message) {
  const errorEl = document.getElementById(`error-${category}`);
  if (errorEl) errorEl.textContent = message || "";
}

function formatArticleDate(dateString) {
  const parsed = new Date(dateString);
  return Number.isNaN(parsed.getTime()) ? "Unknown date" : parsed.toLocaleString();
}

function renderCategoryNews(category) {
  const listEl = document.getElementById(`news-list-${category}`);
  if (!listEl) return;
  if (selectedNewsCategoryFilter && selectedNewsCategoryFilter !== category) {
    listEl.innerHTML = "<p>Filtered by chart selection. Click chart area to reset.</p>";
    return;
  }

  const query = newsSearchInput.value.trim().toLowerCase();
  const sortMode = newsSortSelect.value;
  const filtered = newsByCategory[category].filter((article) => {
    const blob = [article.title, article.source_id, article.description].filter(Boolean).join(" ").toLowerCase();
    return !query || blob.includes(query);
  });
  filtered.sort((a, b) => {
    if (sortMode === "source") return (a.source_id || "").localeCompare(b.source_id || "");
    return new Date(b.pubDate || 0).getTime() - new Date(a.pubDate || 0).getTime();
  });

  listEl.innerHTML = filtered.length
    ? filtered.slice(0, NEWS_LIMIT_PER_CATEGORY).map(renderNewsCard).join("")
    : "<p>No matching articles found.</p>";
}

function renderNewsCard(article) {
  const image = article.image_url || "";
  const source = article.source_id || article.source_name || "Unknown source";
  const author = Array.isArray(article.creator) ? article.creator.join(", ") : "Unknown author";
  return `<article class="news-item">
    ${image ? `<img src="${image}" alt="${(article.title || "News image").replace(/"/g, "&quot;")}">` : ""}
    <h4>${article.title || "Untitled article"}</h4>
    <div class="news-meta">
      <div><strong>Source:</strong> ${source}</div>
      <div><strong>Author:</strong> ${author}</div>
      <div><strong>Date:</strong> ${formatArticleDate(article.pubDate)}</div>
    </div>
    <p class="news-description">${article.description || "No description available."}</p>
    <a class="news-read-more" href="${article.link || "#"}" target="_blank" rel="noopener noreferrer">Read More</a>
  </article>`;
}

function renderAllNews() {
  NEWS_CATEGORIES.forEach((category) => renderCategoryNews(category));
}

function readCachedCategoryNews(category) {
  try {
    const raw = localStorage.getItem(`news-cache-${category}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed.timestamp || !Array.isArray(parsed.articles)) return null;
    if (Date.now() - parsed.timestamp > NEWS_CACHE_TTL_MS) return null;
    return parsed.articles;
  } catch {
    return null;
  }
}

function writeCachedCategoryNews(category, articles) {
  localStorage.setItem(`news-cache-${category}`, JSON.stringify({ timestamp: Date.now(), articles }));
}

async function fetchCategoryNewsFromApi(category, apiKey) {
  let lastError = null;
  for (const base of NEWS_API_BASES) {
    try {
      const url = `${base}?apikey=${encodeURIComponent(apiKey)}&category=${encodeURIComponent(
        category,
      )}&language=en&size=${NEWS_LIMIT_PER_CATEGORY}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Request failed: ${response.status}`);
      const payload = await response.json();
      if (payload.status && payload.status !== "success") throw new Error(payload.message || "API error");
      return Array.isArray(payload.results) ? payload.results : [];
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Unknown news API error");
}

async function loadCategoryNews(category, options = {}) {
  const { forceRefresh = false } = options;
  setNewsError(category, "");
  setNewsLoading(category, true);
  if (!activeNewsApiKey) {
    setNewsLoading(category, false);
    setNewsError(category, "Missing API key. Save your NewsData API key first.");
    return;
  }
  if (!forceRefresh) {
    const cached = readCachedCategoryNews(category);
    if (cached) {
      newsByCategory[category] = cached;
      renderCategoryNews(category);
      setNewsLoading(category, false);
      updateNewsDistributionChart();
      return;
    }
  }
  try {
    const articles = await fetchCategoryNewsFromApi(category, activeNewsApiKey);
    newsByCategory[category] = articles.slice(0, NEWS_LIMIT_PER_CATEGORY);
    writeCachedCategoryNews(category, newsByCategory[category]);
    renderCategoryNews(category);
    updateNewsDistributionChart();
  } catch {
    setNewsError(category, "Could not fetch news for this category.");
    newsByCategory[category] = [];
    renderCategoryNews(category);
  } finally {
    setNewsLoading(category, false);
  }
}

function refreshAllNews(options = {}) {
  NEWS_CATEGORIES.forEach((category) => loadCategoryNews(category, options));
}

function loadHfToken() {
  return localStorage.getItem("HF_TOKEN") || window.VITE_AI_TOKEN || "";
}

function initChatUI() {
  chatToggleBtn.addEventListener("click", () => chatWindow.classList.toggle("hidden"));
  closeChatBtn.addEventListener("click", () => chatWindow.classList.add("hidden"));
  clearChatBtn.addEventListener("click", () => {
    chatHistory = [];
    localStorage.removeItem("chat-history");
    renderChatMessages();
    notify("Chat cleared");
  });

  chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = chatInput.value.trim();
    if (!question) return;
    pushChatMessage("user", question);
    chatInput.value = "";
    chatTyping.classList.remove("hidden");
    try {
      const answer = await askDashboardAssistant(question);
      pushChatMessage("assistant", answer);
    } catch {
      pushChatMessage("assistant", "I can answer only from dashboard data and the AI request failed.");
    } finally {
      chatTyping.classList.add("hidden");
    }
  });
}

function loadChatHistory() {
  try {
    return JSON.parse(localStorage.getItem("chat-history") || "[]");
  } catch {
    return [];
  }
}

function pushChatMessage(role, text) {
  chatHistory.push({ role, text, ts: Date.now() });
  if (chatHistory.length > CHAT_HISTORY_LIMIT) {
    chatHistory = chatHistory.slice(chatHistory.length - CHAT_HISTORY_LIMIT);
  }
  localStorage.setItem("chat-history", JSON.stringify(chatHistory));
  renderChatMessages();
}

function renderChatMessages() {
  chatMessages.innerHTML = chatHistory
    .map((msg) => `<div class="msg ${msg.role}">${msg.text}</div>`)
    .join("");
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function buildDashboardContext() {
  const newsCount = NEWS_CATEGORIES.reduce((acc, c) => acc + newsByCategory[c].length, 0);
  const shortNews = NEWS_CATEGORIES.map(
    (category) =>
      `${category}: ${newsByCategory[category]
        .map((a, i) => `${i + 1}. ${a.title || "Untitled"}`)
        .join(" | ")}`,
  ).join("\n");
  return `ISS data:
- latitude/longitude: ${latLngText.textContent}
- speed: ${currentIssSpeed ? `${currentIssSpeed.toFixed(2)} km/h` : "unknown"}
- location name: ${currentIssLocationName}
- positions tracked: ${trackedPositions.length}
News data:
- total articles visible: ${newsCount}
- by category: technology(${newsByCategory.technology.length}), world(${newsByCategory.world.length})
- titles:
${shortNews}`;
}

function isAllowedDashboardQuestion(question) {
  const q = question.toLowerCase();
  return (
    q.includes("iss") ||
    q.includes("speed") ||
    q.includes("location") ||
    q.includes("news") ||
    q.includes("article") ||
    q.includes("summary")
  );
}

async function askDashboardAssistant(question) {
  if (!isAllowedDashboardQuestion(question)) {
    return "I can only answer questions based on ISS and News dashboard data.";
  }
  if (!activeHfToken) {
    return "Please save a Hugging Face token first. I can only answer using dashboard data.";
  }
  const prompt = `You are restricted assistant. Use only DASHBOARD_DATA. If answer not present, reply exactly:
"I don't have that information in this dashboard."
No outside knowledge.

DASHBOARD_DATA:
${buildDashboardContext()}

User question: ${question}
Answer concisely.`;

  const response = await fetch(HF_MODEL_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${activeHfToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      inputs: prompt,
      parameters: {
        max_new_tokens: 180,
        temperature: 0.2,
        return_full_text: false,
      },
    }),
  });
  if (!response.ok) throw new Error("HF request failed");
  const data = await response.json();
  if (Array.isArray(data) && data[0]?.generated_text) {
    return data[0].generated_text.trim();
  }
  if (typeof data?.generated_text === "string") {
    return data.generated_text.trim();
  }
  return "I don't have that information in this dashboard.";
}
