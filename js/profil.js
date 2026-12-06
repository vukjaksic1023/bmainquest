
"use strict";

const $ = (id) => document.getElementById(id);

const statusEl = $("profile-status");
const formEl = $("profile-form");
const saveButton = $("save-profile");
const logoutButton = $("logout");

let currentUser = null;
let existingGoalId = null;
let publishedMarathons = [];

let privacyPreferencesLoaded = false;

// ============================================================
// STATUS & BUSY HELPERS
// ============================================================

function showStatus(message, type = "") {
    statusEl.textContent = message;
    statusEl.className = type ? `status ${type}` : "status";
    statusEl.hidden = !message;
}

function setBusy(busy) {
    saveButton.disabled = busy;
    logoutButton.disabled = busy;
    formEl.setAttribute("aria-busy", String(busy));

    saveButton.textContent = busy
        ? "Čuvanje izmena…"
        : "Sačuvaj izmene →";
}

// ============================================================
// FORMATTERS & PARSERS
// ============================================================

function parseNullableInt(rawValue) {

    const trimmed = String(rawValue ?? "").trim();

    if (trimmed === "") return null;

    const num = Number(trimmed);

    if (!Number.isInteger(num)) return NaN;

    return num;
}

function parseNullableKmToMeters(rawValue) {

    const trimmed = String(rawValue ?? "").trim();

    if (trimmed === "") return null;

    const km = Number(trimmed);

    if (!Number.isFinite(km) || km < 0) return NaN;

    return Math.round(km * 1000);
}

function metersToKmInput(meters) {

    if (!Number.isFinite(meters) || meters === null) return "";

    const km = meters / 1000;

    return Number.isInteger(km)
        ? String(km)
        : String(Number(km.toFixed(3)));
}

function parseNullableDateIso(rawValue) {

    const trimmed = String(rawValue ?? "").trim();

    if (trimmed === "") return null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return NaN;

    const [y, m, d] = trimmed.split("-").map(Number);

    if (
        y < 1900 ||
        y > 2100 ||
        m < 1 ||
        m > 12 ||
        d < 1 ||
        d > 31
    ) return NaN;

    const check = new Date(Date.UTC(y, m - 1, d));

    if (
        check.getUTCFullYear() !== y ||
        check.getUTCMonth() !== m - 1 ||
        check.getUTCDate() !== d
    ) {
        return NaN;
    }

    return trimmed;
}

function parseOptionalTimeToSeconds(rawValue) {

    const trimmed = String(rawValue ?? "")
        .trim()
        .toLowerCase();

    if (
        trimmed === "" ||
        trimmed === "-" ||
        trimmed === "none" ||
        trimmed === "n/a" ||
        trimmed === "0" ||
        trimmed === "00:00" ||
        trimmed === "0:00" ||
        trimmed === "00:00:00" ||
        trimmed === "0:00:00"
    ) {
        return null;
    }

    const parts = trimmed.split(":").map((p) => p.trim());

    if (parts.length !== 2 && parts.length !== 3) return NaN;

    if (parts.some((p) => !/^\d{1,3}$/.test(p))) return NaN;

    const nums = parts.map(Number);

    if (parts.length === 2) {

        const [mins, secs] = nums;

        if (secs >= 60) return NaN;

        const total = mins * 60 + secs;

        return total > 0 ? total : null;
    }

    const [hours, mins, secs] = nums;

    if (mins >= 60 || secs >= 60) return NaN;

    const total = hours * 3600 + mins * 60 + secs;

    return total > 0 ? total : null;
}

function formatPaceFromSec(sec) {

    if (!Number.isFinite(sec) || sec <= 0) return "";

    const total = Math.round(sec);
    const mins = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, "0");

    return `${mins}:${secs}`;
}

function formatDurationFromSec(sec) {

    if (!Number.isFinite(sec) || sec <= 0) return "";

    const total = Math.round(sec);
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, "0");

    if (hours > 0) {
        return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${secs}`;
    }

    return `${String(mins).padStart(2, "0")}:${secs}`;
}

function formatPaceDisplay(secondsPerKm) {

    if (
        !Number.isFinite(secondsPerKm) ||
        secondsPerKm <= 0
    ) return "--:-- /km";

    const total = Math.round(secondsPerKm);
    const mins = Math.floor(total / 60);
    const secs = String(total % 60).padStart(2, "0");

    return `${mins}:${secs} /km`;
}

function formatDistanceDisplay(meters) {

    if (!Number.isFinite(meters) || meters <= 0) {
        return "0,0 km";
    }

    const km = meters / 1000;

    return `${(
        km >= 100
            ? km.toFixed(1)
            : km.toFixed(2).replace(/\.00$/, ".0")
    ).replace(".", ",")} km`;
}

function parseListInput(rawValue) {

    const raw = String(rawValue ?? "");

    if (!raw.trim()) return [];

    const items = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

    return [...new Set(items)];
}

function getSelectedTrainingDays() {

    const checked = [
        ...formEl.querySelectorAll(
            'input[name="training_days"]:checked'
        )
    ];

    return checked
        .map((el) => Number(el.value))
        .filter((n) =>
            Number.isInteger(n) &&
            n >= 1 &&
            n <= 7
        )
        .sort((a, b) => a - b);
}

function setSelectedTrainingDays(days) {

    const daySet = new Set(
        Array.isArray(days) ? days.map(Number) : []
    );

    const inputs = formEl.querySelectorAll(
        'input[name="training_days"]'
    );

    inputs.forEach((input) => {
        input.checked = daySet.has(Number(input.value));
    });
}

// ============================================================
// POPULATE MARATHON PRESETS (SAFE DOM APIs)
// ============================================================

function populateMarathonPresets(marathons) {

    const select = $("marathon-preset");

    select.replaceChildren();

    const defaultOpt = document.createElement("option");

    defaultOpt.value = "";
    defaultOpt.textContent = "Sopstveni cilj / ručni unos";

    select.append(defaultOpt);

    for (const m of marathons) {

        const opt = document.createElement("option");

        opt.value = m.id;

        const kmText = m.distance_m
            ? ` (${(m.distance_m / 1000).toFixed(1).replace(".", ",")} km)`
            : "";

        const dateText = m.event_date
            ? ` — ${new Date(`${m.event_date}T00:00:00`).toLocaleDateString("sr-Latn-RS")}`
            : "";

        opt.textContent = `${m.name}${kmText}${dateText}`;

        select.append(opt);
    }
}

$("marathon-preset").addEventListener("change", (e) => {

    const selectedId = e.target.value;

    if (!selectedId) return;

    const marathon = publishedMarathons.find(
        (m) => m.id === selectedId
    );

    if (!marathon) return;

    if (!$("primary-goal").value.trim()) {

        $("primary-goal").value = marathon.name;
    }

    if (marathon.distance_m) {

        $("target-distance-km").value =
            metersToKmInput(marathon.distance_m);
    }

    if (marathon.event_date) {

        $("target-date").value = marathon.event_date;
    }
});

// ============================================================
// POPULATE FORM & STATS
// ============================================================

function updateOnboardingBadge(completed) {

    const badge = $("onboarding-badge");

    badge.textContent = completed
        ? "Profil je popunjen"
        : "Profil nije popunjen";

    badge.classList.toggle(
        "is-ready",
        Boolean(completed)
    );
}

function populateStats(sessions) {

    const list = Array.isArray(sessions)
        ? sessions
        : [];

    if (list.length === 0) {

        $("prof-stat-distance").textContent = "0,0 km";
        $("prof-stat-runs").textContent = "0";
        $("prof-stat-pace").textContent = "--:-- /km";

        return;
    }

    let totalDistM = 0;
    let totalDurSec = 0;

    for (const s of list) {

        totalDistM += Number(s.distance_m) || 0;
        totalDurSec += Number(s.duration_sec) || 0;
    }

    const avgPace = totalDistM > 0
        ? totalDurSec / (totalDistM / 1000)
        : null;

    $("prof-stat-distance").textContent =
        formatDistanceDisplay(totalDistM);

    $("prof-stat-runs").textContent =
        String(list.length);

    $("prof-stat-pace").textContent =
        formatPaceDisplay(avgPace);
}

function populateForm({
    user,
    profile,
    runningProfile,
    goal,
    coachPref,
    musicPref,
    privacyPref,
    sessions
}) {

    // BASIC PROFILE

    $("account-email-input").value = user.email || "";

    const fullNameValue =
        profile?.full_name ||
        user.user_metadata?.full_name ||
        "";

    $("full-name").value = fullNameValue;

    const isOnboarded =
        Boolean(profile?.onboarding_completed);

    $("onboarding-completed").checked = isOnboarded;

    updateOnboardingBadge(isOnboarded);

    // RUNNING PROFILE

    $("experience-level").value =
        runningProfile?.experience_level || "";

    $("experience-months").value =
        runningProfile?.experience_months ?? "";

    $("runs-per-week").value =
        runningProfile?.runs_per_week ?? "";

    $("weekly-distance-km").value =
        metersToKmInput(runningProfile?.weekly_distance_m);

    $("longest-run-km").value =
        metersToKmInput(runningProfile?.longest_run_m);

    $("average-pace").value =
        formatPaceFromSec(runningProfile?.average_pace_sec);

    $("completed-marathons").value =
        runningProfile?.completed_marathons ?? "";

    $("pr-5k").value =
        formatDurationFromSec(runningProfile?.pr_5k_sec);

    $("pr-10k").value =
        formatDurationFromSec(runningProfile?.pr_10k_sec);

    $("pr-half").value =
        formatDurationFromSec(
            runningProfile?.pr_half_marathon_sec
        );

    $("pr-marathon").value =
        formatDurationFromSec(
            runningProfile?.pr_marathon_sec
        );

    // ACTIVE GOAL

    existingGoalId = goal?.id || null;

    $("primary-goal").value =
        goal?.primary_goal || "";

    $("target-distance-km").value =
        goal?.target_distance_m
            ? metersToKmInput(goal.target_distance_m)
            : "";

    $("target-date").value =
        goal?.target_date || "";

    $("target-time").value =
        formatDurationFromSec(goal?.target_time_sec);

    $("training-minutes").value =
        goal?.training_minutes ?? "";

    $("preferred-intensity").value =
        goal?.preferred_intensity || "";

    setSelectedTrainingDays(goal?.training_days);

    // COACH PREFERENCES

    $("coach-personality").value =
        coachPref?.coach_personality || "friendly";

    $("feedback-frequency").value =
        coachPref?.feedback_frequency || "medium";

    $("voice-instructions").checked =
        coachPref?.voice_instructions ?? true;

    $("motivational-messages").checked =
        coachPref?.motivational_messages ?? true;

    $("pace-guidance").checked =
        coachPref?.pace_guidance ?? true;

    $("hydration-reminders").checked =
        coachPref?.hydration_reminders ?? true;

    $("personalized-training-plans").checked =
        coachPref?.personalized_training_plans ?? true;

    $("adaptive-training").checked =
        coachPref?.adaptive_training ?? false;

    // MUSIC PREFERENCES

    $("music-genres").value =
        Array.isArray(musicPref?.genres)
            ? musicPref.genres.join(", ")
            : "";

    $("music-artists").value =
        Array.isArray(musicPref?.favorite_artists)
            ? musicPref.favorite_artists.join(", ")
            : "";

    $("preferred-energy").value =
        musicPref?.preferred_energy || "";

    $("automatic-selection").checked =
        Boolean(musicPref?.automatic_selection);

    $("adapt-to-pace").checked =
        Boolean(musicPref?.adapt_to_pace);

    $("reduce-volume-during-voice").checked =
        musicPref?.reduce_volume_during_voice ?? true;

    // PRIVACY PREFERENCES

    $("training-data-collection").checked =
        Boolean(privacyPref?.training_data_collection);

    $("location-tracking").checked =
        Boolean(privacyPref?.location_tracking);

    $("gps-history-collection").checked =
        Boolean(privacyPref?.gps_history_collection);

    $("ai-personalization").checked =
        Boolean(privacyPref?.ai_personalization);

    // NEW: AI CHAT HISTORY

    $("ai-chat-history").checked =
        privacyPref?.ai_chat_history === true;

    // NEW: AI LONG-TERM MEMORY

    $("ai-long-term-memory").checked =
        privacyPref?.ai_long_term_memory === true;

    $("music-personalization").checked =
        Boolean(privacyPref?.music_personalization);

    populateStats(sessions);
}

// ============================================================
// VALIDATION
// ============================================================

function collectAndValidate() {

    const errors = [];

    const fullName = $("full-name").value.trim();

    if (!fullName || fullName.length > 100) {

        errors.push(
            "Ime i prezime su obavezni (od 1 do 100 znakova)."
        );
    }

    const experienceLevel =
        $("experience-level").value || null;

    const experienceMonths =
        parseNullableInt($("experience-months").value);

    if (
        Number.isNaN(experienceMonths) ||
        (
            experienceMonths !== null &&
            experienceMonths < 0
        )
    ) {

        errors.push(
            "Iskustvo u trčanju (u mesecima) mora biti 0 ili više."
        );
    }

    const runsPerWeek =
        parseNullableInt($("runs-per-week").value);

    if (
        Number.isNaN(runsPerWeek) ||
        (
            runsPerWeek !== null &&
            (runsPerWeek < 0 || runsPerWeek > 21)
        )
    ) {

        errors.push(
            "Broj trčanja nedeljno mora biti između 0 i 21."
        );
    }

    const weeklyDistanceM =
        parseNullableKmToMeters(
            $("weekly-distance-km").value
        );

    if (Number.isNaN(weeklyDistanceM)) {

        errors.push(
            "Nedeljna kilometraža mora biti ispravan nenegativan broj u kilometrima."
        );
    }

    const longestRunM =
        parseNullableKmToMeters(
            $("longest-run-km").value
        );

    if (Number.isNaN(longestRunM)) {

        errors.push(
            "Najduže trčanje mora biti ispravan nenegativan broj u kilometrima."
        );
    }

    const averagePaceSec =
        parseOptionalTimeToSeconds(
            $("average-pace").value
        );

    if (Number.isNaN(averagePaceSec)) {

        errors.push(
            "Prosečan tempo mora biti u formatu mm:ss (npr. 5:15 ili 05:15), ili polje ostavi prazno."
        );
    }

    const completedMarathons =
        parseNullableInt(
            $("completed-marathons").value
        );

    if (
        Number.isNaN(completedMarathons) ||
        (
            completedMarathons !== null &&
            completedMarathons < 0
        )
    ) {

        errors.push(
            "Broj završenih maratona mora biti 0 ili više."
        );
    }

    const pr5kSec =
        parseOptionalTimeToSeconds($("pr-5k").value);

    const pr10kSec =
        parseOptionalTimeToSeconds($("pr-10k").value);

    const prHalfSec =
        parseOptionalTimeToSeconds($("pr-half").value);

    const prMarathonSec =
        parseOptionalTimeToSeconds($("pr-marathon").value);

    if (
        Number.isNaN(pr5kSec) ||
        Number.isNaN(pr10kSec) ||
        Number.isNaN(prHalfSec) ||
        Number.isNaN(prMarathonSec)
    ) {

        errors.push(
            "Lični rekordi moraju biti u ispravnom vremenskom formatu (mm:ss ili hh:mm:ss). Ako još nisi trčao tu distancu, ostavi polje prazno ili unesi 0."
        );
    }

    // GOAL VALIDATION

    const primaryGoal =
        $("primary-goal").value.trim();

    const targetDistanceM =
        parseNullableKmToMeters(
            $("target-distance-km").value
        );

    const targetDate =
        parseNullableDateIso(
            $("target-date").value
        );

    const targetTimeSec =
        parseOptionalTimeToSeconds(
            $("target-time").value
        );

    const trainingMinutes =
        parseNullableInt(
            $("training-minutes").value
        );

    const preferredIntensity =
        $("preferred-intensity").value || null;

    const trainingDays =
        getSelectedTrainingDays();

    if (Number.isNaN(targetDate)) {

        errors.push(
            "Datum ciljne trke nije ispravan. Izaberi važeći datum."
        );
    }

    if (
        Number.isNaN(targetDistanceM) ||
        (
            targetDistanceM !== null &&
            targetDistanceM <= 0
        )
    ) {

        errors.push(
            "Ciljna udaljenost mora biti veća od 0 km."
        );
    }

    if (Number.isNaN(targetTimeSec)) {

        errors.push(
            "Ciljno vreme završetka mora biti u formatu mm:ss ili hh:mm:ss, ili polje ostavi prazno."
        );
    }

    if (
        Number.isNaN(trainingMinutes) ||
        (
            trainingMinutes !== null &&
            (
                trainingMinutes < 1 ||
                trainingMinutes > 1440
            )
        )
    ) {

        errors.push(
            "Trajanje treninga mora biti između 1 i 1440 minuta."
        );
    }

    const hasGoalData = Boolean(

        primaryGoal ||

        targetDistanceM !== null ||

        (
            !Number.isNaN(targetDate) &&
            targetDate !== null
        ) ||

        targetTimeSec !== null ||

        trainingMinutes !== null ||

        preferredIntensity ||

        trainingDays.length > 0
    );

    if (hasGoalData) {

        if (!primaryGoal || primaryGoal.length > 500) {

            errors.push(
                "Prilikom postavljanja cilja unesi njegov opis (od 1 do 500 znakova)."
            );
        }

        if (targetDistanceM === null || targetDistanceM <= 0) {

            errors.push(
                "Prilikom postavljanja cilja unesi ciljnu udaljenost u kilometrima."
            );
        }
    }

    // MUSIC VALIDATION

    const genres =
        parseListInput($("music-genres").value);

    const favoriteArtists =
        parseListInput($("music-artists").value);

    const preferredEnergy =
        $("preferred-energy").value || null;

    if (genres.length > 20) {

        errors.push(
            "Možeš uneti najviše 20 muzičkih žanrova."
        );
    }

    if (favoriteArtists.length > 30) {

        errors.push(
            "Možeš uneti najviše 30 omiljenih izvođača."
        );
    }

    if (errors.length > 0) {

        return {
            error: errors.join(" ")
        };
    }

    // RUNNING PROFILE PAYLOAD

    const runningProfileFields = {

        experience_level: experienceLevel,

        experience_months: experienceMonths,

        runs_per_week: runsPerWeek,

        weekly_distance_m: weeklyDistanceM,

        longest_run_m: longestRunM,

        average_pace_sec: averagePaceSec,

        completed_marathons: completedMarathons,

        pr_5k_sec: pr5kSec,

        pr_10k_sec: pr10kSec,

        pr_half_marathon_sec: prHalfSec,

        pr_marathon_sec: prMarathonSec
    };

    // COACH PREFERENCES PAYLOAD

    const coachPrefFields = {

        coach_personality:
            $("coach-personality").value,

        feedback_frequency:
            $("feedback-frequency").value,

        voice_instructions:
            $("voice-instructions").checked,

        motivational_messages:
            $("motivational-messages").checked,

        pace_guidance:
            $("pace-guidance").checked,

        hydration_reminders:
            $("hydration-reminders").checked,

        personalized_training_plans:
            $("personalized-training-plans").checked,

        adaptive_training:
            $("adaptive-training").checked
    };

    // MUSIC PREFERENCES PAYLOAD

    const musicPrefFields = {

        genres,

        favorite_artists: favoriteArtists,

        preferred_energy: preferredEnergy,

        automatic_selection:
            $("automatic-selection").checked,

        adapt_to_pace:
            $("adapt-to-pace").checked,

        reduce_volume_during_voice:
            $("reduce-volume-during-voice").checked
    };

    // PRIVACY PREFERENCES PAYLOAD

    const privacyPrefFields = {

        training_data_collection:
            $("training-data-collection").checked,

        location_tracking:
            $("location-tracking").checked,

        gps_history_collection:
            $("gps-history-collection").checked,

        ai_personalization:
            $("ai-personalization").checked,

        // NEW: SAVE AI CHAT HISTORY PREFERENCE

        ai_chat_history:
            $("ai-chat-history").checked,

        // NEW: SAVE AI LONG-TERM MEMORY PREFERENCE

        ai_long_term_memory:
            $("ai-long-term-memory").checked,

        music_personalization:
            $("music-personalization").checked
    };

    // GOAL PAYLOAD

    const goalFields = {

        primary_goal: primaryGoal,

        target_distance_m: targetDistanceM,

        target_date:
            Number.isNaN(targetDate)
                ? null
                : targetDate,

        target_time_sec: targetTimeSec,

        training_days: trainingDays,

        training_minutes: trainingMinutes,

        preferred_intensity: preferredIntensity,

        is_active: true
    };

    return {

        payload: {

            profile: {

                insert: {

                    id: currentUser.id,

                    full_name: fullName,

                    onboarding_completed:
                        $("onboarding-completed").checked
                },

                update: {

                    full_name: fullName,

                    onboarding_completed:
                        $("onboarding-completed").checked
                }
            },

            runningProfile: {

                insert: {

                    user_id: currentUser.id,

                    ...runningProfileFields
                },

                update: runningProfileFields
            },

            goal: hasGoalData

                ? {

                    id: existingGoalId || null,

                    insert: {

                        user_id: currentUser.id,

                        ...goalFields
                    },

                    update: goalFields
                }

                : null,

            coachPref: {

                insert: {

                    user_id: currentUser.id,

                    ...coachPrefFields
                },

                update: coachPrefFields
            },

            musicPref: {

                insert: {

                    user_id: currentUser.id,

                    ...musicPrefFields
                },

                update: musicPrefFields
            },

            privacyPref: {

                insert: {

                    user_id: currentUser.id,

                    ...privacyPrefFields
                },

                update: privacyPrefFields
            }
        }
    };
}

// ============================================================
// SAVE PROFILE TO SUPABASE
// EXPLICIT SELECT / INSERT / UPDATE
// ============================================================

async function saveUserScopedRow({
    table,
    userId,
    insertPayload,
    updatePayload
}) {

    const {
        data: existingRow,
        error: selectError
    } = await db

        .from(table)

        .select("user_id")

        .eq("user_id", userId)

        .maybeSingle();

    if (selectError) throw selectError;

    if (!existingRow) {

        const { error: insertError } = await db

            .from(table)

            .insert(insertPayload);

        if (insertError) throw insertError;

        return;
    }

    // updatePayload intentionally omits user_id and updated_at

    const { error: updateError } = await db

        .from(table)

        .update(updatePayload)

        .eq("user_id", userId);

    if (updateError) throw updateError;
}

async function saveProfileRow({
    userId,
    insertPayload,
    updatePayload
}) {

    const {
        data: existingProfile,
        error: checkProfileErr
    } = await db

        .from("profiles")

        .select("id")

        .eq("id", userId)

        .maybeSingle();

    if (checkProfileErr) throw checkProfileErr;

    if (!existingProfile) {

        const { error: insProfErr } = await db

            .from("profiles")

            .insert(insertPayload);

        if (insProfErr) throw insProfErr;

        return;
    }

    // updatePayload intentionally omits id and updated_at

    const { error: updProfErr } = await db

        .from("profiles")

        .update(updatePayload)

        .eq("id", userId);

    if (updProfErr) throw updProfErr;
}

async function saveGoalSafe(goalPayload) {

    if (!goalPayload) return;

    let activeGoalId = goalPayload.id;

    if (activeGoalId) {

        const { error: updateError } = await db

            .from("running_goals")

            .update(goalPayload.update)

            .eq("id", activeGoalId)

            .eq("user_id", currentUser.id);

        if (updateError) throw updateError;

    } else {

        const {
            data: insertedGoal,
            error: insertError
        } = await db

            .from("running_goals")

            .insert(goalPayload.insert)

            .select("id")

            .single();

        if (insertError) throw insertError;

        activeGoalId = insertedGoal?.id || null;

        existingGoalId = activeGoalId;
    }

    if (activeGoalId) {

        const {
            error: deactivateOthersError
        } = await db

            .from("running_goals")

            .update({
                is_active: false
            })

            .eq("user_id", currentUser.id)

            .eq("is_active", true)

            .neq("id", activeGoalId);

        if (deactivateOthersError) {

            throw deactivateOthersError;
        }
    }
}

// ============================================================
// FORM SUBMISSION
// ============================================================

formEl.addEventListener("submit", async (event) => {

    event.preventDefault();

    // Prevent saving if privacy preferences were not loaded.

    if (
        !currentUser ||
        !db ||
        !privacyPreferencesLoaded
    ) return;

    showStatus("");

    const {
        error: validationError,
        payload
    } = collectAndValidate();

    if (validationError) {

        showStatus(validationError, "error");

        statusEl.scrollIntoView({
            behavior: "smooth",
            block: "nearest"
        });

        return;
    }

    setBusy(true);

    try {

        await saveProfileRow({

            userId: currentUser.id,

            insertPayload:
                payload.profile.insert,

            updatePayload:
                payload.profile.update
        });

        await Promise.all([

            saveUserScopedRow({

                table: "running_profiles",

                userId: currentUser.id,

                insertPayload:
                    payload.runningProfile.insert,

                updatePayload:
                    payload.runningProfile.update
            }),

            saveUserScopedRow({

                table: "coach_preferences",

                userId: currentUser.id,

                insertPayload:
                    payload.coachPref.insert,

                updatePayload:
                    payload.coachPref.update
            }),

            saveUserScopedRow({

                table: "music_preferences",

                userId: currentUser.id,

                insertPayload:
                    payload.musicPref.insert,

                updatePayload:
                    payload.musicPref.update
            }),

            saveUserScopedRow({

                table: "privacy_preferences",

                userId: currentUser.id,

                insertPayload:
                    payload.privacyPref.insert,

                updatePayload:
                    payload.privacyPref.update
            })
        ]);

        await saveGoalSafe(payload.goal);

        updateOnboardingBadge(
            payload.profile.update.onboarding_completed
        );

        showStatus(

            "Tvoj profil i podešavanja su sačuvani.",

            "success"
        );

        statusEl.scrollIntoView({

            behavior: "smooth",

            block: "nearest"
        });

    } catch (err) {

        console.error("[Profile] Save error:", err);

        showStatus(

            "Trenutno nije moguće sačuvati tvoj profil. Proveri unete podatke i pokušaj ponovo.",

            "error"
        );

    } finally {

        setBusy(false);
    }
});

// ============================================================
// INITIAL LOAD
// ============================================================

async function safeQuery(
    label,
    promise,
    fallbackValue
) {

    try {

        const { data, error } = await promise;

        if (error) {

            console.error(
                `[Profile] ${label} query error:`,
                error
            );

            return fallbackValue;
        }

        return data ?? fallbackValue;

    } catch (err) {

        console.error(
            `[Profile] ${label} unexpected error:`,
            err
        );

        return fallbackValue;
    }
}

// ============================================================
// LOAD PRIVACY PREFERENCES
// NO FALLBACK WHEN DATABASE QUERY FAILS
// ============================================================

async function loadPrivacyPreferences() {

    const { data, error } = await db

        .from("privacy_preferences")

        .select(`
            ai_personalization,
            ai_chat_history,
            ai_long_term_memory,
            training_data_collection,
            location_tracking,
            gps_history_collection,
            music_personalization
        `)

        .eq("user_id", currentUser.id)

        .maybeSingle();

    // Prevent overwriting preferences when loading fails.

    if (error) {

        throw error;
    }

    // If no preferences exist, all toggles default to false.

    return data;
}

// ============================================================
// INITIALIZE PROFILE PAGE
// ============================================================

async function initProfilePage() {

    if (!db) {

        location.replace("index.html");

        return;
    }

    try {

        const {
            data: authData,
            error: authError
        } = await db.auth.getUser();

        if (authError || !authData?.user) {

            location.replace("index.html");

            return;
        }

        currentUser = authData.user;

        const [

            profile,

            runningProfile,

            goal,

            coachPref,

            musicPref,

            privacyPref,

            sessions,

            marathons

        ] = await Promise.all([

            // BASIC PROFILE

            safeQuery(

                "profiles",

                db

                    .from("profiles")

                    .select(
                        "id, full_name, onboarding_completed"
                    )

                    .eq("id", currentUser.id)

                    .maybeSingle(),

                null
            ),

            // RUNNING PROFILE

            safeQuery(

                "running_profiles",

                db

                    .from("running_profiles")

                    .select(`
                        experience_level,
                        experience_months,
                        runs_per_week,
                        weekly_distance_m,
                        longest_run_m,
                        average_pace_sec,
                        completed_marathons,
                        pr_5k_sec,
                        pr_10k_sec,
                        pr_half_marathon_sec,
                        pr_marathon_sec
                    `)

                    .eq("user_id", currentUser.id)

                    .maybeSingle(),

                null
            ),

            // ACTIVE RUNNING GOAL

            safeQuery(

                "running_goals",

                db

                    .from("running_goals")

                    .select(`
                        id,
                        target_distance_m,
                        target_date,
                        target_time_sec,
                        primary_goal,
                        training_days,
                        training_minutes,
                        preferred_intensity
                    `)

                    .eq("user_id", currentUser.id)

                    .eq("is_active", true)

                    .maybeSingle(),

                null
            ),

            // COACH PREFERENCES

            safeQuery(

                "coach_preferences",

                db

                    .from("coach_preferences")

                    .select(`
                        coach_personality,
                        feedback_frequency,
                        voice_instructions,
                        motivational_messages,
                        pace_guidance,
                        hydration_reminders,
                        personalized_training_plans,
                        adaptive_training
                    `)

                    .eq("user_id", currentUser.id)

                    .maybeSingle(),

                null
            ),

            // MUSIC PREFERENCES

            safeQuery(

                "music_preferences",

                db

                    .from("music_preferences")

                    .select(`
                        genres,
                        favorite_artists,
                        preferred_energy,
                        automatic_selection,
                        adapt_to_pace,
                        reduce_volume_during_voice
                    `)

                    .eq("user_id", currentUser.id)

                    .maybeSingle(),

                null
            ),

            // PRIVACY PREFERENCES
            // Includes AI history and long-term memory.

            loadPrivacyPreferences(),

            // TRAINING STATISTICS

            safeQuery(

                "training_sessions",

                db

                    .from("training_sessions")

                    .select("distance_m, duration_sec")

                    .eq("user_id", currentUser.id),

                []
            ),

            // PUBLISHED MARATHONS

            safeQuery(

                "marathons",

                db

                    .from("marathons")

                    .select(
                        "id, name, event_date, distance_m"
                    )

                    .eq("is_published", true)

                    .order("event_date", {
                        ascending: true
                    }),

                []
            )
        ]);

        publishedMarathons = Array.isArray(marathons)

            ? marathons

            : [];

        populateMarathonPresets(
            publishedMarathons
        );

        populateForm({

            user: currentUser,

            profile,

            runningProfile,

            goal,

            coachPref,

            musicPref,

            privacyPref,

            sessions: Array.isArray(sessions)
                ? sessions
                : []
        });

        privacyPreferencesLoaded = true;

        statusEl.hidden = true;

        formEl.hidden = false;

    } catch (err) {

        console.error("[Profile] Init error:", err);

        showStatus(

            "Trenutno nije moguće učitati tvoj profil. Osveži stranicu.",

            "error"
        );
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

        showStatus(

            "Odjavljivanje nije uspelo. Pokušaj ponovo.",

            "error"
        );

        logoutButton.disabled = false;
    }
});

// ============================================================
// START APPLICATION
// ============================================================

initProfilePage();
