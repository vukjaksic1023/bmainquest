"use strict";

const $ = (id) => document.getElementById(id);

const statusEl = $("training-status");
const contentEl = $("training-content");
const formEl = $("manual-training-form");
const feedbackEl = $("form-feedback");
const saveSessionBtn = $("save-session-btn");
const resetSessionBtn = $("reset-session-btn");
const toggleManualBtn = $("btn-toggle-manual");
const manualDrawer = $("manual-drawer");
const logoutButton = $("logout");

const startGpsBtn = $("btn-start-gps");
const stopGpsBtn = $("btn-stop-gps");
const saveGpsRunBtn = $("btn-save-gps-run");

// Centar Beograda
const BELGRADE_CENTER = [44.7866, 20.4489];
const BELGRADE_ZOOM = 13;

const TRAINING_TYPE_LABELS = {
    easy_run: "Lagano trčanje",
    long_run: "Dužina",
    tempo_run: "Tempo trčanje",
    interval: "Intervalni trening",
    recovery_run: "Trčanje oporavka",
    marathon: "Maraton",
    free_run: "Slobodno trčanje",
    rest: "Dan odmora"
};

const SOURCE_LABELS = {
    gps: "GPS",
    manual: "Ručno",
    demo: "Demo"
};

let currentUser = null;
let privacyPref = null;
let sessionsCache = [];

// Mapa i GPS stanje
let map = null;
let runnerMarker = null;
let routePolyline = null;
let watchId = null;
let gpsPoints = [];
let gpsDistanceM = 0;
let gpsStartTimeMs = null;
let gpsElapsedTimer = null;
let gpsElapsedSec = 0;

// ============================================================
// POMOĆNE FUNKCIJE
// ============================================================

function showPageStatus(message, type = "") {
    statusEl.textContent = message;
    statusEl.className = type ? `status ${type}` : "status";
    statusEl.hidden = !message;
}

function showFeedback(message, type = "") {
    feedbackEl.textContent = message;
    feedbackEl.className = type ? `status ${type}` : "status";
    feedbackEl.hidden = !message;
}

function formatDistanceKm(meters) {
    if (!Number.isFinite(meters) || meters <= 0) return "0.0 km";
    const km = meters / 1000;
    return `${km >= 100 ? km.toFixed(1) : km.toFixed(2).replace(/\.00$/, ".0")} km`;
}

function formatPace(secondsPerKm) {
    if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return "--:-- /km";
    const total = Math.round(secondsPerKm);
    const mins = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, "0");
    return `${mins}:${secs} /km`;
}

function formatDurationHuman(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0m 0s";
    const total = Math.round(totalSeconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours > 0) {
        return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
    }
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function formatElapsedClock(sec) {
    const total = Math.max(0, Math.round(sec || 0));
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, "0");
    if (hours > 0) {
        return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${secs}`;
    }
    return `${String(mins).padStart(2, "0")}:${secs}`;
}

function parseTimeToSeconds(rawValue) {
    const trimmed = String(rawValue ?? "").trim();
    if (!trimmed) return NaN;
    const parts = trimmed.split(":").map((p) => p.trim());
    if (parts.length !== 2 && parts.length !== 3) return NaN;
    if (parts.some((p) => !/^\d{1,3}$/.test(p))) return NaN;
    const nums = parts.map(Number);

    if (parts.length === 2) {
        const [mins, secs] = nums;
        if (secs >= 60) return NaN;
        return mins * 60 + secs;
    }

    const [hours, mins, secs] = nums;
    if (mins >= 60 || secs >= 60) return NaN;
    return hours * 3600 + mins * 60 + secs;
}

function parseOptionalInt(rawValue, min, max) {
    const trimmed = String(rawValue ?? "").trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isInteger(num) || num < min || num > max) return NaN;
    return num;
}

function toLocalDatetimeInputValue(dateObj = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

function formatDateDisplay(isoDate) {
    if (!isoDate) return "";
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    return parsed.toLocaleString("sr-RS", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function haversineMeters(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

// ============================================================
// MAPA BEOGRADA (LEAFLET)
// ============================================================

function initBelgradeMap() {
    if (map || typeof L === "undefined" || !$("belgrade-map")) return;

    map = L.map("belgrade-map", {
        center: BELGRADE_CENTER,
        zoom: BELGRADE_ZOOM
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
    }).addTo(map);

    routePolyline = L.polyline([], {
        color: "#ff6500",
        weight: 4,
        opacity: 0.92
    }).addTo(map);
}

function updateMapPosition(lat, lng) {
    if (!map) return;
    const latLng = [lat, lng];

    if (!runnerMarker) {
        runnerMarker = L.circleMarker(latLng, {
            radius: 8,
            color: "#ffb52e",
            weight: 2,
            fillColor: "#ff6500",
            fillOpacity: 1
        }).addTo(map);
    } else {
        runnerMarker.setLatLng(latLng);
    }

    const pathLatLngs = gpsPoints.map((p) => [p.latitude, p.longitude]);
    routePolyline.setLatLngs(pathLatLngs);
    map.panTo(latLng, { animate: true });
}

function resetMapRoute() {
    if (!map) return;
    if (routePolyline) routePolyline.setLatLngs([]);
    if (runnerMarker) {
        map.removeLayer(runnerMarker);
        runnerMarker = null;
    }
    map.setView(BELGRADE_CENTER, BELGRADE_ZOOM);
}

// ============================================================
// STATISTIKA OVOG TRENINGA I DOZVOLE
// ============================================================

function updateCurrentRunStats(coords = null) {
    const km = gpsDistanceM / 1000;
    $("live-distance").textContent = `${km.toFixed(2)} km`;
    $("live-elapsed").textContent = formatElapsedClock(gpsElapsedSec);
    $("live-points-count").textContent = String(gpsPoints.length);

    const currentPaceSec = km > 0.01 && gpsElapsedSec > 0
        ? gpsElapsedSec / km
        : null;
    $("live-pace").textContent = formatPace(currentPaceSec);

    if (coords) {
        $("live-lat").textContent = coords.latitude.toFixed(5);
        $("live-lng").textContent = coords.longitude.toFixed(5);
        $("live-accuracy").textContent = Number.isFinite(coords.accuracy)
            ? `${Math.round(coords.accuracy)} m`
            : "—";
    }
}

function renderPrivacyState() {
    const locationAllowed = Boolean(privacyPref?.location_tracking);
    const gpsHistoryAllowed = Boolean(privacyPref?.gps_history_collection);
    const dataCollectionAllowed = Boolean(privacyPref?.training_data_collection);

    const badge = $("gps-permission-badge");
    if (!locationAllowed) {
        badge.textContent = "Lokacija isključena";
        badge.classList.remove("is-ready");
        startGpsBtn.disabled = true;
        $("live-gps-state").textContent = "Isključeno na profilu";
        $("gps-helper-text").textContent =
            "Praćenje lokacije je isključeno u podešavanjima privatnosti na profilu. Uključi ga na profilu ako želiš praćenje uživo.";
    } else if (!("geolocation" in navigator)) {
        badge.textContent = "GPS nije podržan";
        badge.classList.remove("is-ready");
        startGpsBtn.disabled = true;
        $("live-gps-state").textContent = "Nije dostupno";
        $("gps-helper-text").textContent =
            "Ovaj pregledač ili uređaj ne podržava geolokaciju.";
    } else {
        badge.textContent = "GPS spreman";
        badge.classList.add("is-ready");
        startGpsBtn.disabled = watchId !== null;
        $("live-gps-state").textContent = gpsHistoryAllowed ? "GPS + istorija uključeni" : "GPS uključen";
        $("gps-helper-text").textContent =
            "Mapa je centrirana na Beograd. Klikni „Pokreni praćenje“ za početak.";
    }

    const notice = $("privacy-notice");
    if (!dataCollectionAllowed || !locationAllowed) {
        notice.hidden = false;
        if (!dataCollectionAllowed) {
            $("privacy-notice-title").textContent = "Prikupljanje podataka o treningu je isključeno";
            $("privacy-notice-desc").textContent =
                "U bazi je za čuvanje treninga obavezno da na profilu uključiš „Training Data Collection“ (Prikupljanje podataka o treningu).";
        } else {
            $("privacy-notice-title").textContent = "Praćenje lokacije je isključeno";
            $("privacy-notice-desc").textContent =
                "Možeš koristiti ručni unos ispod, ili uključiti praćenje lokacije na profilu.";
        }
    } else {
        notice.hidden = true;
    }
}

function stopLocationTracking() {
    if (watchId !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
    if (gpsElapsedTimer !== null) {
        clearInterval(gpsElapsedTimer);
        gpsElapsedTimer = null;
    }
    startGpsBtn.disabled = !Boolean(privacyPref?.location_tracking);
    stopGpsBtn.disabled = true;
    saveGpsRunBtn.disabled = gpsElapsedSec <= 0;
    if (watchId === null) {
        $("live-gps-state").textContent = gpsPoints.length > 0 ? "Zaustavljeno" : "Čeka pokretanje";
    }
}

startGpsBtn.addEventListener("click", () => {
    if (!privacyPref?.location_tracking) {
        showFeedback("Praćenje lokacije je isključeno na profilu.", "error");
        return;
    }
    if (!("geolocation" in navigator)) {
        showFeedback("Geolokacija nije podržana u ovom pregledaču.", "error");
        return;
    }

    showFeedback("");
    resetMapRoute();
    gpsPoints = [];
    gpsDistanceM = 0;
    gpsElapsedSec = 0;
    gpsStartTimeMs = Date.now();
    updateCurrentRunStats();

    startGpsBtn.disabled = true;
    stopGpsBtn.disabled = false;
    saveGpsRunBtn.disabled = true;
    $("live-gps-state").textContent = "Aktivno praćenje";

    gpsElapsedTimer = setInterval(() => {
        if (gpsStartTimeMs) {
            gpsElapsedSec = Math.floor((Date.now() - gpsStartTimeMs) / 1000);
            updateCurrentRunStats();
        }
    }, 1000);

    watchId = navigator.geolocation.watchPosition(
        (position) => {
            const { latitude, longitude, accuracy } = position.coords;
            const prev = gpsPoints.length > 0 ? gpsPoints[gpsPoints.length - 1] : null;

            if (prev) {
                const delta = haversineMeters(prev.latitude, prev.longitude, latitude, longitude);
                if (delta >= 2) {
                    gpsDistanceM += delta;
                }
            }

            gpsPoints.push({
                latitude: Number(latitude.toFixed(6)),
                longitude: Number(longitude.toFixed(6)),
                accuracy_m: Number.isFinite(accuracy) && accuracy >= 0 ? Number(accuracy.toFixed(1)) : null,
                recorded_at: new Date(position.timestamp || Date.now()).toISOString()
            });

            updateMapPosition(latitude, longitude);
            updateCurrentRunStats({ latitude, longitude, accuracy });
            saveGpsRunBtn.disabled = false;
        },
        (err) => {
            showFeedback(`Greška pri čitanju lokacije: ${err.message}`, "error");
            stopLocationTracking();
        },
        {
            enableHighAccuracy: true,
            maximumAge: 3000,
            timeout: 15000
        }
    );
});

stopGpsBtn.addEventListener("click", () => {
    stopLocationTracking();
    updateCurrentRunStats();
});

async function refreshSessions() {
    const { data, error } = await db
        .from("training_sessions")
        .select("id, started_at, distance_m, duration_sec, training_type, perceived_effort, notes, source")
        .eq("user_id", currentUser.id)
        .order("started_at", { ascending: false });

    if (!error && Array.isArray(data)) {
        sessionsCache = data;
        renderSessionsList(sessionsCache);
    }
}

async function insertGpsPointsIfAllowed(sessionId) {
    if (!sessionId || gpsPoints.length === 0) return;
    if (!privacyPref?.location_tracking || !privacyPref?.gps_history_collection || !privacyPref?.training_data_collection) {
        return;
    }

    const rows = gpsPoints.map((pt) => ({
        session_id: sessionId,
        user_id: currentUser.id,
        latitude: pt.latitude,
        longitude: pt.longitude,
        accuracy_m: pt.accuracy_m,
        recorded_at: pt.recorded_at
    }));

    const { error } = await db.from("gps_points").insert(rows);
    if (error) {
        throw error;
    }
}

saveGpsRunBtn.addEventListener("click", async () => {
    if (!currentUser || !db) return;
    stopLocationTracking();

    const durationSec = Math.max(1, Math.round(gpsElapsedSec));
    const distanceM = Math.round(gpsDistanceM);

    if (distanceM <= 0) {
        showFeedback("Pređena distanca mora biti veća od 0 m da bi se GPS trening sačuvao u bazi.", "error");
        saveGpsRunBtn.disabled = false;
        return;
    }

    const validTrainingType = $("training-type")?.value;
    const trainingType = validTrainingType && validTrainingType !== "rest"
        ? validTrainingType
        : "free_run";

    saveGpsRunBtn.disabled = true;
    saveGpsRunBtn.textContent = "Čuvanje…";

    try {
        const { data: insertedSession, error } = await db
            .from("training_sessions")
            .insert({
                user_id: currentUser.id,
                training_type: trainingType,
                started_at: new Date(gpsStartTimeMs || Date.now()).toISOString(),
                distance_m: distanceM,
                duration_sec: durationSec,
                source: "gps"
            })
            .select("id")
            .single();

        if (error) throw error;

        await insertGpsPointsIfAllowed(insertedSession?.id);

        showFeedback("GPS trening je sačuvan.", "success");
        gpsPoints = [];
        gpsDistanceM = 0;
        gpsElapsedSec = 0;
        gpsStartTimeMs = null;
        resetMapRoute();
        updateCurrentRunStats();
        await refreshSessions();
    } catch (err) {
        const detail = err?.message ? ` (${err.message})` : "";
        showFeedback(`Nije moguće sačuvati GPS trening${detail}.`, "error");
        saveGpsRunBtn.disabled = false;
    } finally {
        saveGpsRunBtn.textContent = "Sačuvaj ovaj GPS trening";
    }
});

// ============================================================
// DUGME ZA RUČNI UNOS (OTVARA FORMU TEK NA KLIK)
// ============================================================

function resetFormToDefaults() {
    if ($("training-type")) $("training-type").value = "easy_run";
    if ($("started-at")) $("started-at").value = toLocalDatetimeInputValue(new Date());
    if ($("distance-km")) $("distance-km").value = "";
    if ($("duration-input")) $("duration-input").value = "";
    if ($("perceived-effort-input")) $("perceived-effort-input").value = "";
    if ($("notes-input")) $("notes-input").value = "";
}

toggleManualBtn.addEventListener("click", () => {
    const isOpen = !manualDrawer.hidden;
    manualDrawer.hidden = isOpen;
    toggleManualBtn.setAttribute("aria-expanded", String(!isOpen));
    toggleManualBtn.textContent = isOpen ? "Ručni unos treninga" : "Zatvori ručni unos";

    if (!isOpen) {
        resetFormToDefaults();
        manualDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
});

resetSessionBtn.addEventListener("click", () => {
    resetFormToDefaults();
    showFeedback("");
});

formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser || !db) return;

    showFeedback("");

    const rawType = $("training-type")?.value || "easy_run";
    const trainingType = rawType === "rest" ? "recovery_run" : rawType;

    const startedRaw = $("started-at")?.value;
    const startedDate = startedRaw ? new Date(startedRaw) : new Date();
    if (Number.isNaN(startedDate.getTime())) {
        showFeedback("Izaberi ispravan datum i vreme početka.", "error");
        return;
    }

    const distanceKmRaw = $("distance-km")?.value.trim() || "";
    const distanceKm = Number(distanceKmRaw);
    if (!distanceKmRaw || !Number.isFinite(distanceKm) || distanceKm <= 0 || distanceKm > 300) {
        showFeedback("Distanca (km) mora biti veća od 0 (do 300 km).", "error");
        return;
    }

    const durationSec = parseTimeToSeconds($("duration-input")?.value);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
        showFeedback("Trajanje mora biti u formatu mm:ss ili hh:mm:ss (veće od 0).", "error");
        return;
    }

    const distanceM = Math.round(distanceKm * 1000);

    const effortRaw = $("perceived-effort-input")?.value ?? "";
    const perceivedEffort = parseOptionalInt(effortRaw, 1, 10);
    if (Number.isNaN(perceivedEffort)) {
        showFeedback("Napor (perceived effort) mora biti ceo broj od 1 do 10.", "error");
        return;
    }

    const notes = $("notes-input")?.value.trim().slice(0, 2000) || null;

    saveSessionBtn.disabled = true;
    saveSessionBtn.textContent = "Čuvanje…";

    try {
        const payload = {
            user_id: currentUser.id,
            training_type: trainingType,
            started_at: startedDate.toISOString(),
            distance_m: distanceM,
            duration_sec: Math.round(durationSec),
            perceived_effort: perceivedEffort,
            notes,
            source: "manual"
        };

        const { error } = await db.from("training_sessions").insert(payload);
        if (error) throw error;

        showFeedback("Trening je sačuvan.", "success");
        resetFormToDefaults();
        await refreshSessions();
    } catch (err) {
        const detail = err?.message ? ` (${err.message})` : "";
        showFeedback(`Nije moguće sačuvati trening${detail}.`, "error");
    } finally {
        saveSessionBtn.disabled = false;
        saveSessionBtn.textContent = "Sačuvaj trening";
    }
});

// ============================================================
// PREGLED TRENINGA (POVEZANO SA POČETNOM STRANICOM)
// ============================================================

function formatSessionsCount(count) {
    if (count === 1) return "1 trening";
    if (count >= 2 && count <= 4) return `${count} treninga`;
    return `${count} treninga`;
}

function renderSelectedSession(session) {
    const section = $("selected-session-section");
    const card = $("selected-session-card");

    if (!session) {
        section.hidden = true;
        card.replaceChildren();
        return;
    }

    card.replaceChildren();

    const header = document.createElement("div");
    header.className = "card-header";

    const title = document.createElement("h3");
    title.textContent = TRAINING_TYPE_LABELS[session.training_type] || "Trening";

    const badge = document.createElement("span");
    badge.className = "badge is-ready";
    badge.textContent = formatDateDisplay(session.started_at);

    header.append(title, badge);

    const paceSec = session.distance_m > 0
        ? session.duration_sec / (session.distance_m / 1000)
        : null;

    const dl = document.createElement("dl");
    dl.className = "detail-list";

    const rows = [
        ["Distanca", formatDistanceKm(session.distance_m)],
        ["Trajanje", formatDurationHuman(session.duration_sec)],
        ["Prosečan tempo", formatPace(paceSec)],
        ["Izvor", SOURCE_LABELS[session.source] || session.source || "Ručno"],
        ["Napor (1–10)", session.perceived_effort ? `${session.perceived_effort} / 10` : "Nije uneto"],
        ["Beleške", session.notes && session.notes.trim() ? session.notes.trim() : "Nema beleški"]
    ];

    for (const [label, value] of rows) {
        const row = document.createElement("div");
        row.className = "detail-row";
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        row.append(dt, dd);
        dl.append(row);
    }

    card.append(header, dl);
    section.hidden = false;
}

$("close-selected-btn").addEventListener("click", () => {
    renderSelectedSession(null);
});

function renderSessionsList(sessions) {
    const listEl = $("all-sessions-list");
    listEl.replaceChildren();

    const list = Array.isArray(sessions) ? sessions : [];
    $("sessions-count-label").textContent = formatSessionsCount(list.length);

    if (list.length === 0) {
        $("sessions-empty").hidden = false;
        listEl.hidden = true;
        return;
    }

    for (const session of list) {
        const li = document.createElement("li");
        li.className = "session-item session-item--clickable";
        li.tabIndex = 0;
        li.setAttribute("role", "button");

        const main = document.createElement("div");
        main.className = "session-item__main";

        const title = document.createElement("span");
        title.className = "session-item__title";
        title.textContent = TRAINING_TYPE_LABELS[session.training_type] || "Trening";

        const date = document.createElement("span");
        date.className = "session-item__date";
        date.textContent = formatDateDisplay(session.started_at);

        main.append(title, date);

        const stats = document.createElement("div");
        stats.className = "session-item__stats";

        const dist = document.createElement("span");
        dist.textContent = formatDistanceKm(session.distance_m);

        const pace = document.createElement("span");
        const paceSec = session.distance_m > 0
            ? session.duration_sec / (session.distance_m / 1000)
            : null;
        pace.textContent = formatPace(paceSec);

        stats.append(dist, pace);
        li.append(main, stats);

        const openDetails = () => {
            renderSelectedSession(session);
            $("selected-session-section").scrollIntoView({ behavior: "smooth", block: "nearest" });
        };

        li.addEventListener("click", openDetails);
        li.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openDetails();
            }
        });

        listEl.append(li);
    }

    $("sessions-empty").hidden = true;
    listEl.hidden = false;
}

// ============================================================
// INICIJALIZACIJA I ODJAVA
// ============================================================

async function safeQuery(promise, fallbackValue) {
    try {
        const { data, error } = await promise;
        if (error) return fallbackValue;
        return data ?? fallbackValue;
    } catch {
        return fallbackValue;
    }
}

async function initTrainingPage() {
    if (!db) {
        location.replace("index.html");
        return;
    }

    try {
        const { data: authData, error: authError } = await db.auth.getUser();
        if (authError || !authData?.user) {
            location.replace("index.html");
            return;
        }

        currentUser = authData.user;
        $("account-email").textContent = currentUser.email
            ? `Prijavljen kao ${currentUser.email}`
            : "Prijavljen korisnik";

        const [privData, sessionsData] = await Promise.all([
            safeQuery(
                db
                    .from("privacy_preferences")
                    .select("training_data_collection, location_tracking, gps_history_collection")
                    .eq("user_id", currentUser.id)
                    .maybeSingle(),
                null
            ),
            safeQuery(
                db
                    .from("training_sessions")
                    .select("id, started_at, distance_m, duration_sec, training_type, perceived_effort, notes, source")
                    .eq("user_id", currentUser.id)
                    .order("started_at", { ascending: false }),
                []
            )
        ]);

        privacyPref = privData;
        sessionsCache = Array.isArray(sessionsData) ? sessionsData : [];

        renderPrivacyState();
        updateCurrentRunStats();
        renderSessionsList(sessionsCache);

        statusEl.hidden = true;
        contentEl.hidden = false;

        initBelgradeMap();
        if (map) {
            setTimeout(() => map.invalidateSize(), 50);
        }

        const params = new URLSearchParams(window.location.search);
        const sessionIdParam = params.get("session");
        if (sessionIdParam) {
            const matched = sessionsCache.find((s) => String(s.id) === String(sessionIdParam));
            if (matched) {
                renderSelectedSession(matched);
            }
        }
    } catch {
        showPageStatus("Nije moguće učitati stranicu treninga.", "error");
    }
}

logoutButton.addEventListener("click", async () => {
    stopLocationTracking();
    logoutButton.disabled = true;
    try {
        const { error } = await db.auth.signOut();
        if (error) throw error;
        location.replace("index.html");
    } catch {
        showPageStatus("Odjava nije uspela.", "error");
        logoutButton.disabled = false;
    }
});

window.addEventListener("beforeunload", stopLocationTracking);
initTrainingPage();
