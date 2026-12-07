
"use strict";

const $ = (id) => document.getElementById(id);

const homeStatus = $("home-status");
const homeContent = $("home-content");
const logoutButton = $("logout");

const TRAINING_TYPE_LABELS = {
    easy_run: "Lagano trčanje",
    long_run: "Dugo trčanje",
    interval: "Intervalni trening",
    tempo_run: "Tempo trčanje",
    recovery_run: "Trčanje za oporavak",
    marathon: "Maraton",
    free_run: "Slobodno trčanje",
    rest: "Dan odmora"
};

const INTENSITY_LABELS = {
    low: "Nizak",
    moderate: "Umeren",
    high: "Visok"
};

const DAY_LABELS = {
    1: "Pon",
    2: "Uto",
    3: "Sre",
    4: "Čet",
    5: "Pet",
    6: "Sub",
    7: "Ned"
};

// ============================================================
// FORMATTING HELPERS
// ============================================================

function formatDistanceKm(meters) {
    if (!Number.isFinite(meters) || meters <= 0) return "0,0 km";
    const km = meters / 1000;
    return `${(km >= 100 ? km.toFixed(1) : km.toFixed(2).replace(/\.00$/, ".0")).replace(".", ",")} km`;
}

function formatPace(secondsPerKm) {
    if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return "--:-- /km";
    const total = Math.round(secondsPerKm);
    const mins = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, "0");
    return `${mins}:${secs} /km`;
}

function formatDuration(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "Nije podešeno";
    const total = Math.round(totalSeconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;

    if (hours > 0) {
        return `${hours} h ${String(minutes).padStart(2, "0")} min ${String(seconds).padStart(2, "0")} s`;
    }
    return `${minutes} min ${String(seconds).padStart(2, "0")} s`;
}

function formatTrainingDays(days) {
    if (!Array.isArray(days) || days.length === 0) return "Nije podešeno";
    const sorted = [...days].sort((a, b) => a - b);
    return sorted.map((d) => DAY_LABELS[d] || "").filter(Boolean).join(", ");
}

function formatDateDisplay(isoDate) {
    if (!isoDate) return "";
    const parsed = new Date(`${isoDate}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    return parsed.toLocaleDateString("sr-Latn-RS", {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}

function formatDateTimeDisplay(isoTimestamp) {
    if (!isoTimestamp) return "";
    const parsed = new Date(isoTimestamp);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleDateString("sr-Latn-RS", {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}

function getStartOfWeekLocal() {
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
    monday.setHours(0, 0, 0, 0);
    return monday;
}

function getTodayIsoLocal() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function getDaysUntil(isoDate) {
    if (!isoDate) return null;
    const today = new Date(`${getTodayIsoLocal()}T00:00:00`);
    const target = new Date(`${isoDate}T00:00:00`);
    if (Number.isNaN(target.getTime())) return null;
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

// ============================================================
// RENDER FUNCTIONS (SAFE DOM APIs ONLY)
// ============================================================

function renderHeaderAndProfile(user, profile) {
    const now = new Date();
    $("today-date").textContent = now.toLocaleDateString("sr-Latn-RS", {
        weekday: "long",
        month: "short",
        day: "numeric"
    });

    const displayName =
        (profile && profile.full_name) ||
        user.user_metadata?.full_name ||
        "trkaču";

    $("welcome").textContent = `Dobro došao, ${displayName}!`;
    $("account-email").textContent = user.email
        ? `Prijavljen kao ${user.email}`
        : "Prijavljen korisnik";

    const isOnboardingDone = Boolean(profile && profile.onboarding_completed === true);
    $("profile-banner").hidden = isOnboardingDone;
}

function renderTrainingStats(sessions, runningProfile) {
    const list = Array.isArray(sessions) ? sessions : [];

    if (list.length === 0) {
        $("stat-total-distance").textContent = "0,0 km";
        $("stat-total-distance-sub").textContent = "Još nema evidentiranih trčanja";

        $("stat-total-runs").textContent = "0";
        $("stat-total-runs-sub").textContent = "Započni trening i prati svoj napredak";

        $("stat-avg-pace").textContent = "--:-- /km";
        $("stat-avg-pace-sub").textContent = "Izračunato na osnovu evidentiranih trčanja";

        $("stat-week-distance").textContent = "0,0 km";
        $("stat-week-runs").textContent = "0 treninga od ponedeljka";

        $("recent-empty").hidden = false;
        $("recent-list").hidden = true;
        return;
    }

    let totalDistanceM = 0;
    let totalDurationSec = 0;
    let weekDistanceM = 0;
    let weekRunsCount = 0;

    const weekStart = getStartOfWeekLocal();

    for (const session of list) {
        const dist = Number(session.distance_m) || 0;
        const dur = Number(session.duration_sec) || 0;

        totalDistanceM += dist;
        totalDurationSec += dur;

        if (session.started_at) {
            const started = new Date(session.started_at);
            if (!Number.isNaN(started.getTime()) && started >= weekStart) {
                weekDistanceM += dist;
                weekRunsCount += 1;
            }
        }
    }

    const avgPaceSec = totalDistanceM > 0
        ? totalDurationSec / (totalDistanceM / 1000)
        : null;

    $("stat-total-distance").textContent = formatDistanceKm(totalDistanceM);
    $("stat-total-distance-sub").textContent = `Broj evidentiranih trčanja: ${list.length}`;

    $("stat-total-runs").textContent = String(list.length);
    $("stat-total-runs-sub").textContent = runningProfile?.completed_marathons
        ? `Broj završenih maratona: ${runningProfile.completed_marathons}`
        : "Evidentirani treninzi";

    $("stat-avg-pace").textContent = formatPace(avgPaceSec);
    $("stat-avg-pace-sub").textContent = "Ukupan prosečan tempo";

    $("stat-week-distance").textContent = formatDistanceKm(weekDistanceM);
    $("stat-week-runs").textContent = `Treninzi od ponedeljka: ${weekRunsCount}`;

    renderRecentSessions(list.slice(0, 4));
}

function renderRecentSessions(recentSessions) {
    const listEl = $("recent-list");
    listEl.replaceChildren();

    if (recentSessions.length === 0) {
        $("recent-empty").hidden = false;
        listEl.hidden = true;
        return;
    }

    for (const session of recentSessions) {
        const li = document.createElement("li");
        li.className = "session-item";

        const main = document.createElement("div");
        main.className = "session-item__main";

        const title = document.createElement("span");
        title.className = "session-item__title";
        title.textContent = TRAINING_TYPE_LABELS[session.training_type] || "Trčanje";

        const date = document.createElement("span");
        date.className = "session-item__date";
        date.textContent = formatDateTimeDisplay(session.started_at);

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
        listEl.append(li);
    }

    $("recent-empty").hidden = true;
    listEl.hidden = false;
}

function renderGoalAndCountdown(goal, sessions, runningProfile) {
    if (!goal) {
        $("countdown-badge").textContent = "Datum nije podešen";
        $("countdown-badge").classList.remove("is-ready");
        $("goal-title").textContent = "Nema aktivnog cilja";
        $("goal-meta").textContent = "Podesi ciljni maraton i datum trke na svom profilu kako bi započelo odbrojavanje.";
        $("countdown-box").hidden = true;
        $("goal-action-link").textContent = "Podesi cilj na profilu →";

        $("goal-distance-badge").textContent = "—";
        $("goal-progress-empty").hidden = false;
        $("goal-progress-content").hidden = true;
        return;
    }

    $("goal-title").textContent = goal.primary_goal;
    $("goal-action-link").textContent = "Ažuriraj cilj na profilu →";

    const targetKmText = formatDistanceKm(goal.target_distance_m);
    $("goal-distance-badge").textContent = targetKmText;

    if (goal.target_date) {
        const daysLeft = getDaysUntil(goal.target_date);
        $("countdown-badge").textContent = formatDateDisplay(goal.target_date);

        if (daysLeft !== null && daysLeft > 0) {
            $("countdown-badge").classList.add("is-ready");
            $("countdown-box").hidden = false;
            $("countdown-days").textContent = String(daysLeft);
            $("countdown-label").textContent =
                daysLeft % 10 === 1 && daysLeft % 100 !== 11
                    ? "dan do trke"
                    : "dana do trke";

            $("goal-meta").textContent = `Ciljna udaljenost: ${targetKmText}`;

        } else if (daysLeft === 0) {
            $("countdown-badge").classList.add("is-ready");
            $("countdown-box").hidden = false;
            $("countdown-days").textContent = "DANAS";
            $("countdown-label").textContent = "Danas je dan trke";
            $("goal-meta").textContent = `Ciljna udaljenost: ${targetKmText}`;

        } else {
            $("countdown-badge").classList.remove("is-ready");
            $("countdown-box").hidden = true;
            $("goal-meta").textContent = `Datum ciljne trke (${formatDateDisplay(goal.target_date)}) je prošao. Ažuriraj sledeći cilj na profilu.`;
        }
    } else {
        $("countdown-badge").textContent = "Fleksibilan datum";
        $("countdown-badge").classList.remove("is-ready");
        $("countdown-box").hidden = true;
        $("goal-meta").textContent = `Ciljna udaljenost: ${targetKmText}. Dodaj datum trke na profilu da bi započelo odbrojavanje.`;
    }

    let longestRunM = 0;

    for (const s of sessions) {
        if ((Number(s.distance_m) || 0) > longestRunM) {
            longestRunM = Number(s.distance_m);
        }
    }

    if (longestRunM === 0 && runningProfile?.longest_run_m) {
        longestRunM = Number(runningProfile.longest_run_m) || 0;
    }

    const rawPercent = goal.target_distance_m > 0
        ? Math.min(100, Math.round((longestRunM / goal.target_distance_m) * 100))
        : 0;

    $("progress-caption").textContent = `Najduže trčanje (${formatDistanceKm(longestRunM)}) u odnosu na cilj od ${targetKmText}`;
    $("progress-percent").textContent = `${rawPercent}%`;
    $("goal-progressbar").setAttribute("aria-valuenow", String(rawPercent));
    $("goal-progress-fill").style.width = `${rawPercent}%`;

    $("detail-longest-run").textContent = formatDistanceKm(longestRunM);
    $("detail-target-time").textContent = formatDuration(goal.target_time_sec);
    $("detail-training-days").textContent = formatTrainingDays(goal.training_days);
    $("detail-intensity").textContent = INTENSITY_LABELS[goal.preferred_intensity] || "Nije podešeno";

    $("goal-progress-empty").hidden = true;
    $("goal-progress-content").hidden = false;
}

function renderNextWorkout(nextWorkout, activePlan) {
    if (!nextWorkout) {
        $("workout-date-badge").textContent = "Nema rasporeda";
        $("workout-date-badge").classList.remove("is-ready");
        $("workout-empty").hidden = false;
        $("workout-content").hidden = true;
        return;
    }

    $("workout-date-badge").textContent = formatDateDisplay(nextWorkout.scheduled_date);
    $("workout-date-badge").classList.add("is-ready");

    $("workout-type").textContent =
        TRAINING_TYPE_LABELS[nextWorkout.training_type] || "Planirani trening";

    $("workout-plan-name").textContent = activePlan?.title
        ? `Plan: ${activePlan.title}`
        : "Personalizovani plan treninga";

    $("workout-distance").textContent = nextWorkout.target_distance_m
        ? formatDistanceKm(nextWorkout.target_distance_m)
        : "Fleksibilno";

    $("workout-duration").textContent = nextWorkout.target_duration_sec
        ? formatDuration(nextWorkout.target_duration_sec)
        : "Fleksibilno";

    $("workout-pace").textContent = nextWorkout.target_pace_sec
        ? formatPace(nextWorkout.target_pace_sec)
        : "Lagan intenzitet";

    if (nextWorkout.instructions && nextWorkout.instructions.trim()) {
        $("workout-instructions").textContent = nextWorkout.instructions.trim();
        $("workout-instructions").hidden = false;
    } else {
        $("workout-instructions").hidden = true;
    }

    $("workout-empty").hidden = true;
    $("workout-content").hidden = false;
}

// ============================================================
// DATA LOADING
// ============================================================

async function safeQuery(label, promise, fallbackValue) {
    try {
        const { data, error } = await promise;

        if (error) {
            console.error(`[Dashboard] ${label} query error:`, error);
            return fallbackValue;
        }

        return data ?? fallbackValue;

    } catch (err) {
        console.error(`[Dashboard] ${label} unexpected error:`, err);
        return fallbackValue;
    }
}

async function loadDashboard() {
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

        const user = authData.user;
        const todayIso = getTodayIsoLocal();

        const [
            profileData,
            runningProfileData,
            goalData,
            sessionsData,
            planData,
            workoutData
        ] = await Promise.all([
            safeQuery(
                "profiles",
                db
                    .from("profiles")
                    .select("id, full_name, onboarding_completed")
                    .eq("id", user.id)
                    .maybeSingle(),
                null
            ),

            safeQuery(
                "running_profiles",
                db
                    .from("running_profiles")
                    .select("experience_level, weekly_distance_m, longest_run_m, average_pace_sec, completed_marathons")
                    .eq("user_id", user.id)
                    .maybeSingle(),
                null
            ),

            safeQuery(
                "running_goals",
                db
                    .from("running_goals")
                    .select("id, target_distance_m, target_date, target_time_sec, primary_goal, training_days, training_minutes, preferred_intensity")
                    .eq("user_id", user.id)
                    .eq("is_active", true)
                    .maybeSingle(),
                null
            ),

            safeQuery(
                "training_sessions",
                db
                    .from("training_sessions")
                    .select("id, started_at, distance_m, duration_sec, training_type")
                    .eq("user_id", user.id)
                    .in("source", ["gps", "manual"])
                    .order("started_at", { ascending: false }),
                []
            ),

            safeQuery(
                "training_plans",
                db
                    .from("training_plans")
                    .select("id, title, status")
                    .eq("user_id", user.id)
                    .eq("status", "active")
                    .order("created_at", { ascending: false })
                    .limit(1)
                    .maybeSingle(),
                null
            ),

            safeQuery(
                "planned_workouts",
                db
                    .from("planned_workouts")
                    .select("id, plan_id, scheduled_date, training_type, target_distance_m, target_duration_sec, target_pace_sec, instructions, status")
                    .eq("user_id", user.id)
                    .eq("status", "pending")
                    .gte("scheduled_date", todayIso)
                    .order("scheduled_date", { ascending: true })
                    .limit(1)
                    .maybeSingle(),
                null
            )
        ]);

        const sessions = Array.isArray(sessionsData) ? sessionsData : [];

        renderHeaderAndProfile(user, profileData);
        renderTrainingStats(sessions, runningProfileData);
        renderGoalAndCountdown(goalData, sessions, runningProfileData);
        renderNextWorkout(workoutData, planData);

        homeStatus.hidden = true;
        homeContent.hidden = false;

    } catch (err) {
        console.error("[Dashboard] Fatal error:", err);
        homeStatus.className = "status error";
        homeStatus.textContent =
            "Trenutno nije moguće učitati početnu stranicu. Proveri internet vezu i osveži stranicu.";
    }
}

// ============================================================
// LOG OUT
// ============================================================

logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;

    try {
        const { error } = await db.auth.signOut();

        if (error) throw error;

        location.replace("index.html");

    } catch {
        homeStatus.hidden = false;
        homeStatus.className = "status error";
        homeStatus.textContent = "Odjavljivanje nije uspelo. Pokušaj ponovo.";
        logoutButton.disabled = false;
    }
});

loadDashboard();
