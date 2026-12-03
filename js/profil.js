/* ============================================================
   BMAINQUEST — PROFILE PAGE CONTROLLER (js/profil.js)
   Prepared for future Supabase & AI Coach backend integration.
   Do NOT hardcode API keys, user IDs, or credentials here.
   ============================================================ */

(function () {
  "use strict";

  const TRAINING_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const MUSIC_GENRES = [
    "Pop",
    "Rock",
    "Hip-Hop",
    "Electronic",
    "House",
    "Techno",
    "Classical",
    "Metal",
    "Indie",
    "Jazz",
    "Other"
  ];

  // Health fields are intentionally excluded from session/local persistence
  // unless explicitly persisted via an authenticated Supabase backend.
  const HEALTH_FIELD_IDS = new Set([
    "current_fitness_level",
    "previous_injuries",
    "physical_limitations",
    "average_sleep_duration",
    "resting_heart_rate",
    "current_fatigue_level",
    "medical_training_restrictions",
    "health_data_consent"
  ]);

  const TOGGLE_IDS = [
    "voice_instructions",
    "motivational_messages",
    "pace_guidance",
    "hydration_reminders",
    "personalized_training_plans",
    "adaptive_training_intensity",
    "ai_personalization",
    "automatic_music_selection",
    "adapt_music_to_running_pace",
    "reduce_music_volume_during_coach_instructions",
    "privacy_ai_data_personalization",
    "privacy_training_data_collection",
    "privacy_location_data_permission",
    "privacy_health_data_permission",
    "privacy_music_preferences_collection"
  ];

  const DEFAULT_PROFILE_STATE = {
    // profiles table
    first_name: "",
    last_name: "",
    email: "",
    age: "",
    gender: "",
    height_cm: "",
    weight_kg: "",
    profile_picture_url: "Slike/Logo.png",

    // running_profiles table
    experience_level: "",
    running_experience_duration: "",
    runs_per_week: "",
    weekly_distance: "",
    longest_run: "",
    average_running_pace: "",
    completed_marathons: "",
    pr_5k_time: "",
    pr_10k_time: "",
    pr_half_marathon_time: "",
    pr_marathon_time: "",

    // running_goals table
    target_race: "",
    race_date: "",
    target_finish_time: "",
    primary_goal: "",
    available_training_days: [],
    available_training_time_per_day: "",
    preferred_training_intensity: "",
    preferred_training_time: "",

    // health_profiles table (optional, never stored in localStorage)
    current_fitness_level: "",
    previous_injuries: "",
    physical_limitations: "",
    average_sleep_duration: "",
    resting_heart_rate: "",
    current_fatigue_level: "5",
    medical_training_restrictions: "",
    health_data_consent: false,

    // coach_preferences table
    coach_personality: "Friendly",
    feedback_frequency: "Medium",
    voice_instructions: true,
    motivational_messages: true,
    pace_guidance: true,
    hydration_reminders: true,
    personalized_training_plans: true,
    adaptive_training_intensity: true,
    ai_personalization: true,

    // music_preferences table
    music_genres: [],
    favorite_artists: "",
    preferred_music_energy: "",
    automatic_music_selection: false,
    adapt_music_to_running_pace: false,
    reduce_music_volume_during_coach_instructions: true,

    // privacy & security toggles
    privacy_ai_data_personalization: true,
    privacy_training_data_collection: true,
    privacy_location_data_permission: false,
    privacy_health_data_permission: false,
    privacy_music_preferences_collection: true
  };

  const DEFAULT_STATISTICS_STATE = {
    hasData: false,
    totalDistanceKm: 0,
    completedRuns: 0,
    averagePaceSecPerKm: null,
    bestPaceSecPerKm: null,
    totalRunningTimeSec: 0,
    longestRunKm: 0,
    trainingConsistencyPct: 0,
    trainingPlanCompletionPct: 0,
    weeklyDistanceKm: 0,
    monthlyDistanceKm: 0,
    weeklySeriesKm: [0, 0, 0, 0, 0, 0],
    paceSeriesSecPerKm: []
  };

  const DEFAULT_AI_PROFILE_STATE = {
    hasInsights: false,
    learningProgressPct: 0,
    scores: {
      endurance: null,
      speed: null,
      consistency: null,
      recovery: null,
      readiness: null,
      goalProgress: null
    },
    insights: "",
    strengths: "",
    areasForImprovement: "",
    recommendedFocus: "",
    preferredConditions: "",
    estimatedSustainablePace: "",
    lastAnalysisAt: "",
    analyzedSessionsCount: 0,
    conclusions: []
  };

  let currentProfile = structuredClone(DEFAULT_PROFILE_STATE);
  let snapshotBeforeEdit = structuredClone(DEFAULT_PROFILE_STATE);
  let isEditing = false;
  let hasUnsavedChanges = false;
  let pendingConfirmAction = null;
  let pendingAvatarPreviewUrl = null;
  let pendingAvatarFile = null;

  const dom = {};

  function cacheDom() {
    dom.form = document.getElementById("profile_form");
    dom.editBtn = document.getElementById("edit_profile_btn");
    dom.saveBtn = document.getElementById("save_profile_btn");
    dom.cancelBtn = document.getElementById("cancel_profile_btn");
    dom.unsavedBadge = document.getElementById("unsaved_badge");
    dom.sessionStatus = document.getElementById("profile_session_status");

    dom.avatarPreview = document.getElementById("profile_avatar_preview");
    dom.avatarFrame = document.getElementById("profile_avatar_frame");
    dom.avatarInput = document.getElementById("profile_picture_input");

    dom.headerName = document.getElementById("profile_header_title");
    dom.headerExp = document.getElementById("header_experience_level");
    dom.headerRace = document.getElementById("header_target_race");

    dom.completionPct = document.getElementById("profile_completion_percent");
    dom.completionFill = document.getElementById("profile_completion_fill");
    dom.completionBarWrap = document.getElementById("profile_completion_bar_wrap");

    dom.quickDistance = document.getElementById("quick_total_distance");
    dom.quickRuns = document.getElementById("quick_completed_runs");
    dom.quickPace = document.getElementById("quick_avg_pace");
    dom.quickTime = document.getElementById("quick_total_time");

    dom.aiLearningPct = document.getElementById("ai_learning_percent");
    dom.aiLearningFill = document.getElementById("ai_learning_fill");
    dom.aiLearningBarWrap = document.getElementById("ai_learning_bar_wrap");
    dom.aiEmptyState = document.getElementById("ai_empty_state");
    dom.aiPopulatedContent = document.getElementById("ai_populated_content");
    dom.aiConclusionsList = document.getElementById("ai_conclusions_list");
    dom.viewAiAnalysisBtn = document.getElementById("view_ai_analysis_btn");

    dom.sleepInput = document.getElementById("average_sleep_duration");
    dom.sleepReadout = document.getElementById("sleep_duration_readout");
    dom.fatigueInput = document.getElementById("current_fatigue_level");
    dom.fatigueReadout = document.getElementById("fatigue_level_readout");

    dom.trainingDaysGroup = document.getElementById("training_days_group");
    dom.musicGenresGroup = document.getElementById("music_genres_group");

    dom.viewFullStatsBtn = document.getElementById("view_full_statistics_btn");
    dom.changePasswordBtn = document.getElementById("change_password_btn");
    dom.exportDataBtn = document.getElementById("export_data_btn");
    dom.clearAiMemoryBtn = document.getElementById("clear_ai_memory_btn");
    dom.deleteAccountBtn = document.getElementById("delete_account_btn");
    dom.logoutBtn = document.getElementById("logout_btn");

    dom.confirmModal = document.getElementById("profile_confirm_modal");
    dom.confirmModalTitle = document.getElementById("confirm_modal_title");
    dom.confirmModalMessage = document.getElementById("confirm_modal_message");
    dom.confirmModalClose = document.getElementById("confirm_modal_close");
    dom.confirmModalCancel = document.getElementById("confirm_modal_cancel");
    dom.confirmModalAccept = document.getElementById("confirm_modal_accept");

    dom.aiModal = document.getElementById("ai_analysis_modal");
    dom.aiModalBody = document.getElementById("ai_modal_body");
    dom.aiModalClose = document.getElementById("ai_modal_close");
    dom.aiModalDone = document.getElementById("ai_modal_done");
  }

  /**
   * Parses MM:SS or HH:MM:SS into total seconds, or returns null if empty.
   * Returns NaN if non-empty string does not match valid time format.
   */
  function parseTimeToSeconds(rawValue) {
    const trimmed = String(rawValue || "").trim();
    if (!trimmed) return null;

    const parts = trimmed.split(":").map((p) => p.trim());
    if (parts.length !== 2 && parts.length !== 3) return Number.NaN;
    if (!parts.every((p) => /^\d{1,2}$/.test(p))) return Number.NaN;

    const nums = parts.map((p) => Number.parseInt(p, 10));
    if (parts.length === 2) {
      const [minutes, seconds] = nums;
      if (seconds >= 60) return Number.NaN;
      return minutes * 60 + seconds;
    }

    const [hours, minutes, seconds] = nums;
    if (minutes >= 60 || seconds >= 60) return Number.NaN;
    return hours * 3600 + minutes * 60 + seconds;
  }

  function formatSecondsToClock(totalSec) {
    if (typeof totalSec !== "number" || !Number.isFinite(totalSec) || totalSec < 0) {
      return "00:00:00";
    }
    const sec = Math.floor(totalSec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
  }

  function formatPaceFromSeconds(secPerKm) {
    if (typeof secPerKm !== "number" || !Number.isFinite(secPerKm) || secPerKm <= 0) {
      return "--:-- /km";
    }
    const rounded = Math.round(secPerKm);
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} /km`;
  }

  function formatDurationHoursMinutes(totalSec) {
    if (typeof totalSec !== "number" || !Number.isFinite(totalSec) || totalSec <= 0) {
      return "0h 00m";
    }
    const totalMinutes = Math.round(totalSec / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }

  function setStatusMessage(message, type) {
    if (!dom.sessionStatus) return;
    if (!message) {
      dom.sessionStatus.hidden = true;
      dom.sessionStatus.textContent = "";
      dom.sessionStatus.className = "status";
      return;
    }
    dom.sessionStatus.hidden = false;
    dom.sessionStatus.textContent = message;
    dom.sessionStatus.className = type ? `status ${type}` : "status";
  }

  function markUnsaved(dirty) {
    hasUnsavedChanges = Boolean(dirty);
    if (dom.unsavedBadge) {
      dom.unsavedBadge.hidden = !hasUnsavedChanges;
    }
  }

  function setEditableMode(editing) {
    isEditing = Boolean(editing);

    if (dom.editBtn) dom.editBtn.hidden = isEditing;
    if (dom.saveBtn) dom.saveBtn.hidden = !isEditing;
    if (dom.cancelBtn) dom.cancelBtn.hidden = !isEditing;
    if (dom.avatarFrame) dom.avatarFrame.classList.toggle("is-editing", isEditing);

    if (!dom.form) return;
    const controls = dom.form.querySelectorAll("input, select, textarea, button.profile-chip, button.profile-switch");
    controls.forEach((el) => {
      // Email is controlled by Supabase Authentication flow
      if (el.id === "email") {
        el.readOnly = true;
        return;
      }
      if (el.type === "file") {
        el.disabled = !isEditing;
        return;
      }
      if (el.classList.contains("profile-chip") || el.classList.contains("profile-switch")) {
        el.disabled = !isEditing;
        return;
      }
      if (el.type === "range") {
        el.disabled = !isEditing;
        return;
      }
      el.disabled = !isEditing;
    });
  }

  function clearAllFieldErrors() {
    if (!dom.form) return;
    dom.form.querySelectorAll(".profile-field-error").forEach((el) => {
      el.textContent = "";
    });
    dom.form.querySelectorAll(".is-invalid").forEach((el) => {
      el.classList.remove("is-invalid");
    });
  }

  function setFieldError(fieldId, message) {
    const input = document.getElementById(fieldId);
    const errorEl = dom.form ? dom.form.querySelector(`[data-error-for="${fieldId}"]`) : null;
    if (input) input.classList.add("is-invalid");
    if (errorEl) errorEl.textContent = message;
  }

  /**
   * Loads profile data from session / future Supabase tables:
   * profiles, running_profiles, running_goals, health_profiles, coach_preferences, music_preferences.
   */
  async function loadProfile() {
    // TODO [Supabase Integration]:
    // 1. Check active session via js/auth.js / Supabase client (do not hardcode keys or user_id).
    // 2. Fetch rows by user_id from: profiles, running_profiles, running_goals,
    //    health_profiles (only if consented), coach_preferences, music_preferences.
    // 3. Map returned database records into profile state and call populateProfileForm(data).
    currentProfile = structuredClone(DEFAULT_PROFILE_STATE);
    populateProfileForm(currentProfile);
    setEditableMode(false);
    markUnsaved(false);
    updateProfileCompletion(currentProfile);
  }

  /**
   * Populates DOM form controls, selectable chips, toggles, and header summary from data object.
   */
  function populateProfileForm(data) {
    const merged = { ...DEFAULT_PROFILE_STATE, ...(data || {}) };

    const textOrNumberIds = [
      "first_name",
      "last_name",
      "email",
      "age",
      "gender",
      "height_cm",
      "weight_kg",
      "experience_level",
      "running_experience_duration",
      "runs_per_week",
      "weekly_distance",
      "longest_run",
      "average_running_pace",
      "completed_marathons",
      "pr_5k_time",
      "pr_10k_time",
      "pr_half_marathon_time",
      "pr_marathon_time",
      "target_race",
      "race_date",
      "target_finish_time",
      "primary_goal",
      "available_training_time_per_day",
      "preferred_training_intensity",
      "preferred_training_time",
      "current_fitness_level",
      "previous_injuries",
      "physical_limitations",
      "resting_heart_rate",
      "medical_training_restrictions",
      "coach_personality",
      "feedback_frequency",
      "favorite_artists",
      "preferred_music_energy"
    ];

    textOrNumberIds.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.value = merged[id] !== undefined && merged[id] !== null ? String(merged[id]) : "";
    });

    // Sleep slider (optional, shows "Not set" until interacted or populated)
    if (dom.sleepInput && dom.sleepReadout) {
      if (merged.average_sleep_duration !== "" && merged.average_sleep_duration !== null && merged.average_sleep_duration !== undefined) {
        dom.sleepInput.value = String(merged.average_sleep_duration);
        dom.sleepInput.dataset.unset = "false";
        dom.sleepReadout.textContent = `${Number(merged.average_sleep_duration).toFixed(1)}h`;
      } else {
        dom.sleepInput.value = "7.5";
        dom.sleepInput.dataset.unset = "true";
        dom.sleepReadout.textContent = "Not set";
      }
    }

    // Fatigue slider (1..10)
    if (dom.fatigueInput && dom.fatigueReadout) {
      const fatigueVal = merged.current_fatigue_level !== "" ? String(merged.current_fatigue_level) : "5";
      dom.fatigueInput.value = fatigueVal;
      dom.fatigueReadout.textContent = `${fatigueVal} / 10`;
    }

    // Consent checkbox
    const consentCheckbox = document.getElementById("health_data_consent");
    if (consentCheckbox) {
      consentCheckbox.checked = Boolean(merged.health_data_consent);
    }

    // Avatar
    if (dom.avatarPreview) {
      dom.avatarPreview.src = merged.profile_picture_url || "Slike/Logo.png";
    }

    // Selectable training days
    const selectedDays = Array.isArray(merged.available_training_days) ? merged.available_training_days : [];
    if (dom.trainingDaysGroup) {
      dom.trainingDaysGroup.querySelectorAll(".profile-chip").forEach((chip) => {
        const active = selectedDays.includes(chip.dataset.day);
        chip.setAttribute("aria-pressed", String(active));
        chip.classList.toggle("is-selected", active);
      });
    }

    // Selectable music genres
    const selectedGenres = Array.isArray(merged.music_genres) ? merged.music_genres : [];
    if (dom.musicGenresGroup) {
      dom.musicGenresGroup.querySelectorAll(".profile-chip").forEach((chip) => {
        const active = selectedGenres.includes(chip.dataset.genre);
        chip.setAttribute("aria-pressed", String(active));
        chip.classList.toggle("is-selected", active);
      });
    }

    // Switch controls
    TOGGLE_IDS.forEach((id) => {
      const sw = document.getElementById(id);
      if (!sw) return;
      sw.setAttribute("aria-checked", String(Boolean(merged[id])));
    });

    updateHeaderSummary(merged);
    updateProfileCompletion(merged);
  }

  /**
   * Collects current form values and serializes time fields both for UI and seconds representation.
   */
  function getProfileData() {
    const readVal = (id) => {
      const el = document.getElementById(id);
      return el ? String(el.value || "").trim() : "";
    };

    const readSwitch = (id) => {
      const el = document.getElementById(id);
      return el ? el.getAttribute("aria-checked") === "true" : false;
    };

    const selectedDays = [];
    if (dom.trainingDaysGroup) {
      dom.trainingDaysGroup.querySelectorAll('.profile-chip[aria-pressed="true"]').forEach((chip) => {
        if (chip.dataset.day) selectedDays.push(chip.dataset.day);
      });
    }

    const selectedGenres = [];
    if (dom.musicGenresGroup) {
      dom.musicGenresGroup.querySelectorAll('.profile-chip[aria-pressed="true"]').forEach((chip) => {
        if (chip.dataset.genre) selectedGenres.push(chip.dataset.genre);
      });
    }

    const sleepValue =
      dom.sleepInput && dom.sleepInput.dataset.unset !== "true" ? String(dom.sleepInput.value) : "";

    const fatigueValue = dom.fatigueInput ? String(dom.fatigueInput.value) : "5";
    const consentChecked = Boolean(document.getElementById("health_data_consent")?.checked);

    const formData = {
      first_name: readVal("first_name"),
      last_name: readVal("last_name"),
      email: readVal("email"),
      age: readVal("age"),
      gender: readVal("gender"),
      height_cm: readVal("height_cm"),
      weight_kg: readVal("weight_kg"),
      profile_picture_url: pendingAvatarPreviewUrl || currentProfile.profile_picture_url || "Slike/Logo.png",

      experience_level: readVal("experience_level"),
      running_experience_duration: readVal("running_experience_duration"),
      runs_per_week: readVal("runs_per_week"),
      weekly_distance: readVal("weekly_distance"),
      longest_run: readVal("longest_run"),
      average_running_pace: readVal("average_running_pace"),
      completed_marathons: readVal("completed_marathons"),
      pr_5k_time: readVal("pr_5k_time"),
      pr_10k_time: readVal("pr_10k_time"),
      pr_half_marathon_time: readVal("pr_half_marathon_time"),
      pr_marathon_time: readVal("pr_marathon_time"),

      target_race: readVal("target_race"),
      race_date: readVal("race_date"),
      target_finish_time: readVal("target_finish_time"),
      primary_goal: readVal("primary_goal"),
      available_training_days: selectedDays,
      available_training_time_per_day: readVal("available_training_time_per_day"),
      preferred_training_intensity: readVal("preferred_training_intensity"),
      preferred_training_time: readVal("preferred_training_time"),

      current_fitness_level: readVal("current_fitness_level"),
      previous_injuries: readVal("previous_injuries"),
      physical_limitations: readVal("physical_limitations"),
      average_sleep_duration: sleepValue,
      resting_heart_rate: readVal("resting_heart_rate"),
      current_fatigue_level: fatigueValue,
      medical_training_restrictions: readVal("medical_training_restrictions"),
      health_data_consent: consentChecked,

      coach_personality: readVal("coach_personality") || "Friendly",
      feedback_frequency: readVal("feedback_frequency") || "Medium",
      voice_instructions: readSwitch("voice_instructions"),
      motivational_messages: readSwitch("motivational_messages"),
      pace_guidance: readSwitch("pace_guidance"),
      hydration_reminders: readSwitch("hydration_reminders"),
      personalized_training_plans: readSwitch("personalized_training_plans"),
      adaptive_training_intensity: readSwitch("adaptive_training_intensity"),
      ai_personalization: readSwitch("ai_personalization"),

      music_genres: selectedGenres,
      favorite_artists: readVal("favorite_artists"),
      preferred_music_energy: readVal("preferred_music_energy"),
      automatic_music_selection: readSwitch("automatic_music_selection"),
      adapt_music_to_running_pace: readSwitch("adapt_music_to_running_pace"),
      reduce_music_volume_during_coach_instructions: readSwitch("reduce_music_volume_during_coach_instructions"),

      privacy_ai_data_personalization: readSwitch("privacy_ai_data_personalization"),
      privacy_training_data_collection: readSwitch("privacy_training_data_collection"),
      privacy_location_data_permission: readSwitch("privacy_location_data_permission"),
      privacy_health_data_permission: readSwitch("privacy_health_data_permission"),
      privacy_music_preferences_collection: readSwitch("privacy_music_preferences_collection"),

      // Normalized seconds payload for Supabase columns (*_seconds)
      durations_in_seconds: {
        average_running_pace_sec_per_km: parseTimeToSeconds(readVal("average_running_pace")),
        pr_5k_seconds: parseTimeToSeconds(readVal("pr_5k_time")),
        pr_10k_seconds: parseTimeToSeconds(readVal("pr_10k_time")),
        pr_half_marathon_seconds: parseTimeToSeconds(readVal("pr_half_marathon_time")),
        pr_marathon_seconds: parseTimeToSeconds(readVal("pr_marathon_time")),
        target_finish_time_seconds: parseTimeToSeconds(readVal("target_finish_time"))
      }
    };

    return formData;
  }

  /**
   * Validates profile form values and returns { valid: boolean, errors: Record<string, string> }.
   */
  function validateProfile(data) {
    clearAllFieldErrors();
    const errors = {};

    const checkNumberRange = (fieldId, rawVal, min, max, label) => {
      if (!rawVal) return;
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num < min || num > max) {
        errors[fieldId] = `${label} must be between ${min} and ${max}.`;
      }
    };

    const checkTimeField = (fieldId, rawVal, label) => {
      if (!rawVal) return;
      const parsed = parseTimeToSeconds(rawVal);
      if (Number.isNaN(parsed) || parsed === null || parsed <= 0) {
        errors[fieldId] = `${label} must use valid MM:SS or HH:MM:SS format.`;
      }
    };

    if (isEditing && !data.first_name) {
      errors.first_name = "First name is required.";
    }
    if (isEditing && !data.last_name) {
      errors.last_name = "Last name is required.";
    }

    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      errors.email = "Enter a valid email address.";
    }

    checkNumberRange("age", data.age, 14, 110, "Age");
    checkNumberRange("height_cm", data.height_cm, 100, 240, "Height");
    checkNumberRange("weight_kg", data.weight_kg, 35, 250, "Weight");

    checkNumberRange("runs_per_week", data.runs_per_week, 0, 14, "Runs per week");
    checkNumberRange("weekly_distance", data.weekly_distance, 0, 350, "Weekly distance");
    checkNumberRange("longest_run", data.longest_run, 0, 100, "Longest run");
    checkNumberRange("completed_marathons", data.completed_marathons, 0, 200, "Completed marathons");
    checkNumberRange("available_training_time_per_day", data.available_training_time_per_day, 10, 360, "Training time per day");

    checkTimeField("average_running_pace", data.average_running_pace, "Average running pace");
    checkTimeField("pr_5k_time", data.pr_5k_time, "5K personal best");
    checkTimeField("pr_10k_time", data.pr_10k_time, "10K personal best");
    checkTimeField("pr_half_marathon_time", data.pr_half_marathon_time, "Half marathon personal best");
    checkTimeField("pr_marathon_time", data.pr_marathon_time, "Marathon personal best");
    checkTimeField("target_finish_time", data.target_finish_time, "Target finish time");

    checkNumberRange("resting_heart_rate", data.resting_heart_rate, 30, 140, "Resting heart rate");

    if (data.average_sleep_duration) {
      checkNumberRange("average_sleep_duration", data.average_sleep_duration, 3, 12, "Average sleep duration");
    }

    if (data.current_fatigue_level) {
      checkNumberRange("current_fatigue_level", data.current_fatigue_level, 1, 10, "Current fatigue level");
    }

    Object.entries(errors).forEach(([fieldId, msg]) => setFieldError(fieldId, msg));

    return {
      valid: Object.keys(errors).length === 0,
      errors
    };
  }

  /**
   * Saves changes in current session state and exposes hook points for Supabase persistence.
   * Explicitly clarifies that data is NOT yet permanently persisted in Supabase until backend is wired.
   */
  async function saveProfile() {
    const candidate = getProfileData();
    const result = validateProfile(candidate);

    if (!result.valid) {
      setStatusMessage("Please fix the highlighted form fields before saving.", "error");
      return false;
    }

    // TODO [Supabase Integration]:
    // Persist candidate fields into Supabase tables using authenticated user_id:
    // - profiles (first_name, last_name, age, gender, height_cm, weight_kg, profile_picture_url)
    // - running_profiles (experience_level, running_experience_duration, runs_per_week, weekly_distance, longest_run, average_running_pace_sec, completed_marathons, pr_*_seconds)
    // - running_goals (target_race, race_date, target_finish_time_seconds, primary_goal, available_training_days, available_training_time_per_day, preferred_training_intensity, preferred_training_time)
    // - health_profiles (only when health_data_consent is true; never write to localStorage)
    // - coach_preferences & music_preferences
    // TODO [AI Context Pipeline]:
    // Trigger server-side context refresh so the AI coach has updated user profile & preferences.

    currentProfile = structuredClone(candidate);
    pendingAvatarFile = null;
    pendingAvatarPreviewUrl = null;
    snapshotBeforeEdit = structuredClone(currentProfile);

    updateHeaderSummary(currentProfile);
    updateProfileCompletion(currentProfile);
    setEditableMode(false);
    markUnsaved(false);

    setStatusMessage(
      "Changes updated for the current session only — not yet permanently saved to Supabase until backend integration is connected.",
      "success"
    );
    return true;
  }

  function cancelProfileChanges() {
    if (pendingAvatarPreviewUrl && pendingAvatarPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(pendingAvatarPreviewUrl);
    }
    pendingAvatarPreviewUrl = null;
    pendingAvatarFile = null;

    currentProfile = structuredClone(snapshotBeforeEdit);
    clearAllFieldErrors();
    populateProfileForm(currentProfile);
    setEditableMode(false);
    markUnsaved(false);
    setStatusMessage("Editing cancelled. Reverted to last session state.", "");
  }

  function updateHeaderSummary(data) {
    const fullName = [data.first_name, data.last_name].filter(Boolean).join(" ").trim();
    if (dom.headerName) {
      dom.headerName.textContent = fullName || "Runner Name";
    }
    if (dom.headerExp) {
      dom.headerExp.textContent = data.experience_level || "Not set";
    }
    if (dom.headerRace) {
      dom.headerRace.textContent = data.target_race || "Not set";
    }
  }

  /**
   * Calculates completion percentage across core non-health profile fields only.
   */
  function updateProfileCompletion(data = currentProfile) {
    const coreChecks = [
      Boolean(data.first_name),
      Boolean(data.last_name),
      Boolean(data.age),
      Boolean(data.height_cm),
      Boolean(data.weight_kg),
      Boolean(data.experience_level),
      Boolean(data.runs_per_week),
      Boolean(data.weekly_distance),
      Boolean(data.target_race),
      Boolean(data.primary_goal),
      Array.isArray(data.available_training_days) && data.available_training_days.length > 0
    ];

    const completedCount = coreChecks.filter(Boolean).length;
    const pct = Math.round((completedCount / coreChecks.length) * 100);

    if (dom.completionPct) dom.completionPct.textContent = `${pct}%`;
    if (dom.completionFill) dom.completionFill.style.width = `${pct}%`;
    if (dom.completionBarWrap) dom.completionBarWrap.setAttribute("aria-valuenow", String(pct));
    return pct;
  }

  /**
   * Loads Running Statistics from training_sessions / aggregated stats (read-only).
   */
  async function loadStatistics(statsOverride) {
    // TODO [Supabase Integration]:
    // Query training_sessions and aggregated metrics for the authenticated user_id.
    const stats = { ...DEFAULT_STATISTICS_STATE, ...(statsOverride || {}) };

    if (dom.quickDistance) dom.quickDistance.textContent = `${Number(stats.totalDistanceKm || 0).toFixed(1)} km`;
    if (dom.quickRuns) dom.quickRuns.textContent = String(stats.completedRuns || 0);
    if (dom.quickPace) dom.quickPace.textContent = stats.hasData ? formatPaceFromSeconds(stats.averagePaceSecPerKm) : "--:-- /km";
    if (dom.quickTime) dom.quickTime.textContent = formatDurationHoursMinutes(stats.totalRunningTimeSec || 0);

    const setStat = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setStat("stat_total_distance", `${Number(stats.totalDistanceKm || 0).toFixed(1)} km`);
    setStat("stat_total_running_time", formatSecondsToClock(stats.totalRunningTimeSec || 0));
    setStat("stat_completed_sessions", String(stats.completedRuns || 0));
    setStat("stat_average_pace", stats.hasData ? formatPaceFromSeconds(stats.averagePaceSecPerKm) : "No data yet");
    setStat("stat_best_pace", stats.hasData ? formatPaceFromSeconds(stats.bestPaceSecPerKm) : "No data yet");
    setStat("stat_longest_run", `${Number(stats.longestRunKm || 0).toFixed(1)} km`);
    setStat("stat_training_consistency", `${Number(stats.trainingConsistencyPct || 0)}%`);
    setStat("stat_plan_completion", `${Number(stats.trainingPlanCompletionPct || 0)}%`);
    setStat("stat_weekly_distance", `${Number(stats.weeklyDistanceKm || 0).toFixed(1)} km`);
    setStat("stat_monthly_distance", `${Number(stats.monthlyDistanceKm || 0).toFixed(1)} km`);

    renderSimpleCharts(stats);
  }

  function renderSimpleCharts(stats) {
    const weeklySvg = document.getElementById("weekly_distance_chart");
    if (weeklySvg) {
      const series = Array.isArray(stats.weeklySeriesKm) && stats.weeklySeriesKm.length > 0
        ? stats.weeklySeriesKm
        : [0, 0, 0, 0, 0, 0];
      const maxVal = Math.max(10, ...series.map((n) => Number(n) || 0));
      const barWidth = 36;
      const gap = 18;
      const startX = 28;
      const baseY = 122;
      const chartHeight = 90;

      const bars = series
        .map((val, idx) => {
          const num = Number(val) || 0;
          const h = Math.max(3, Math.round((num / maxVal) * chartHeight));
          const x = startX + idx * (barWidth + gap);
          const y = baseY - h;
          return `
            <rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="6" fill="#ff6500" opacity="0.88" />
            <text x="${x + barWidth / 2}" y="140" text-anchor="middle" fill="#aa9c8e" font-size="11">W${idx + 1}</text>
          `;
        })
        .join("");

      weeklySvg.innerHTML = `
        <line x1="20" y1="${baseY}" x2="345" y2="${baseY}" stroke="#382a1e" stroke-width="1.5" />
        ${bars}
      `;
    }

    const paceSvg = document.getElementById("pace_consistency_chart");
    if (paceSvg) {
      if (!stats.hasData || !Array.isArray(stats.paceSeriesSecPerKm) || stats.paceSeriesSecPerKm.length < 2) {
        paceSvg.innerHTML = `
          <line x1="20" y1="118" x2="345" y2="118" stroke="#382a1e" stroke-width="1.5" />
          <text x="180" y="76" text-anchor="middle" fill="#aa9c8e" font-size="12">No training session pace series yet</text>
        `;
      } else {
        const pts = stats.paceSeriesSecPerKm;
        const minP = Math.min(...pts);
        const maxP = Math.max(...pts);
        const span = Math.max(1, maxP - minP);
        const coords = pts.map((p, i) => {
          const x = 30 + (i / (pts.length - 1)) * 300;
          const y = 26 + ((p - minP) / span) * 84;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        paceSvg.innerHTML = `
          <line x1="20" y1="122" x2="345" y2="122" stroke="#382a1e" stroke-width="1.5" />
          <polyline fill="none" stroke="#ffb52e" stroke-width="2.5" points="${coords.join(" ")}" />
        `;
      }
    }
  }

  /**
   * Loads AI Running Profile & AI Learning Progress (read-only).
   * Never fabricates metrics when no verified session/criteria data exists.
   */
  async function loadAIProfile(aiOverride) {
    // TODO [Supabase Integration & AI Backend]:
    // Fetch AI profile summary and stored conclusions from Supabase (ai_memory / running_profiles).
    // AI model calls happen exclusively through a secure backend, never directly from browser JS.
    const ai = { ...DEFAULT_AI_PROFILE_STATE, ...(aiOverride || {}) };

    const learningPct = Math.max(0, Math.min(100, Number(ai.learningProgressPct || 0)));
    if (dom.aiLearningPct) dom.aiLearningPct.textContent = `${learningPct}%`;
    if (dom.aiLearningFill) dom.aiLearningFill.style.width = `${learningPct}%`;
    if (dom.aiLearningBarWrap) dom.aiLearningBarWrap.setAttribute("aria-valuenow", String(learningPct));

    const showInsights = Boolean(ai.hasInsights);
    if (dom.aiEmptyState) dom.aiEmptyState.hidden = showInsights;
    if (dom.aiPopulatedContent) dom.aiPopulatedContent.hidden = !showInsights;

    if (showInsights) {
      const scoreKeys = [
        ["endurance", "ai_score_endurance", "ai_bar_endurance"],
        ["speed", "ai_score_speed", "ai_bar_speed"],
        ["consistency", "ai_score_consistency", "ai_bar_consistency"],
        ["recovery", "ai_score_recovery", "ai_bar_recovery"],
        ["readiness", "ai_score_readiness", "ai_bar_readiness"],
        ["goalProgress", "ai_score_goal", "ai_bar_goal"]
      ];

      scoreKeys.forEach(([key, textId, barId]) => {
        const raw = ai.scores ? ai.scores[key] : null;
        const scoreEl = document.getElementById(textId);
        const barEl = document.getElementById(barId);
        if (typeof raw === "number" && Number.isFinite(raw)) {
          const clamped = Math.max(0, Math.min(100, Math.round(raw)));
          if (scoreEl) scoreEl.textContent = `${clamped}/100`;
          if (barEl) barEl.style.width = `${clamped}%`;
        } else {
          if (scoreEl) scoreEl.textContent = "--";
          if (barEl) barEl.style.width = "0%";
        }
      });

      const setDetail = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val || "—";
      };

      setDetail("ai_insights_text", ai.insights);
      setDetail("ai_strengths_text", ai.strengths);
      setDetail("ai_improvements_text", ai.areasForImprovement);
      setDetail("ai_focus_text", ai.recommendedFocus);
      setDetail("ai_conditions_text", ai.preferredConditions);
      setDetail("ai_sustainable_pace_text", ai.estimatedSustainablePace);
      setDetail("ai_last_analysis_text", ai.lastAnalysisAt);
      setDetail("ai_analyzed_sessions_text", String(ai.analyzedSessionsCount || 0));
    }

    renderAIConclusions(Array.isArray(ai.conclusions) ? ai.conclusions : []);
  }

  function renderAIConclusions(conclusions) {
    if (!dom.aiConclusionsList) return;
    dom.aiConclusionsList.innerHTML = "";

    if (!conclusions.length) {
      const note = document.createElement("p");
      note.className = "profile-muted-note";
      note.textContent = "No saved AI conclusions available yet.";
      dom.aiConclusionsList.appendChild(note);
      return;
    }

    conclusions.forEach((item) => {
      const row = document.createElement("div");
      row.className = "profile-conclusion-item";

      const p = document.createElement("p");
      p.className = "profile-conclusion-text";
      p.textContent = item.text || "";

      const actions = document.createElement("div");
      actions.className = "profile-conclusion-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "profile-btn profile-btn-ghost";
      editBtn.textContent = "Correct";
      editBtn.addEventListener("click", () => {
        // TODO [Supabase Integration]: Update corrected conclusion in ai_memory table.
        setStatusMessage("AI conclusion correction will sync once Supabase ai_memory is connected.", "");
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "profile-btn profile-btn-danger-outline";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => {
        openConfirmModal({
          title: "Delete AI Conclusion",
          message: "Remove this stored AI observation? This action requires backend confirmation once connected.",
          actionKey: "delete_ai_conclusion"
        });
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      row.appendChild(p);
      row.appendChild(actions);
      dom.aiConclusionsList.appendChild(row);
    });
  }

  function setupAccordions() {
    document.querySelectorAll(".profile-accordion-trigger").forEach((trigger) => {
      trigger.addEventListener("click", () => {
        const expanded = trigger.getAttribute("aria-expanded") === "true";
        const panelId = trigger.getAttribute("aria-controls");
        const panel = panelId ? document.getElementById(panelId) : null;
        const card = trigger.closest(".profile-collapsible");

        trigger.setAttribute("aria-expanded", String(!expanded));
        if (panel) panel.hidden = expanded;
        if (card) card.classList.toggle("is-open", !expanded);
      });
    });
  }

  function setupChips() {
    if (dom.trainingDaysGroup) {
      dom.trainingDaysGroup.querySelectorAll(".profile-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          if (!isEditing) return;
          const pressed = chip.getAttribute("aria-pressed") === "true";
          chip.setAttribute("aria-pressed", String(!pressed));
          chip.classList.toggle("is-selected", !pressed);
          markUnsaved(true);
          updateProfileCompletion(getProfileData());
        });
      });
    }

    if (dom.musicGenresGroup) {
      dom.musicGenresGroup.querySelectorAll(".profile-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          if (!isEditing) return;
          const pressed = chip.getAttribute("aria-pressed") === "true";
          chip.setAttribute("aria-pressed", String(!pressed));
          chip.classList.toggle("is-selected", !pressed);
          markUnsaved(true);
        });
      });
    }
  }

  function setupSwitches() {
    TOGGLE_IDS.forEach((id) => {
      const sw = document.getElementById(id);
      if (!sw) return;
      sw.addEventListener("click", () => {
        if (!isEditing) return;
        const current = sw.getAttribute("aria-checked") === "true";
        sw.setAttribute("aria-checked", String(!current));
        markUnsaved(true);
      });
    });
  }

  function setupSlidersAndInputs() {
    if (dom.sleepInput && dom.sleepReadout) {
      dom.sleepInput.addEventListener("input", () => {
        dom.sleepInput.dataset.unset = "false";
        dom.sleepReadout.textContent = `${Number(dom.sleepInput.value).toFixed(1)}h`;
        markUnsaved(true);
      });
    }

    if (dom.fatigueInput && dom.fatigueReadout) {
      dom.fatigueInput.addEventListener("input", () => {
        dom.fatigueReadout.textContent = `${dom.fatigueInput.value} / 10`;
        markUnsaved(true);
      });
    }

    if (dom.avatarInput) {
      dom.avatarInput.addEventListener("change", (event) => {
        const file = event.target.files && event.target.files[0];
        if (!file) return;

        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
          setStatusMessage("Please select a PNG, JPG, or WEBP image for your profile picture.", "error");
          return;
        }
        if (file.size > 5 * 1024 * 1024) {
          setStatusMessage("Profile picture must be 5 MB or smaller.", "error");
          return;
        }

        if (pendingAvatarPreviewUrl && pendingAvatarPreviewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(pendingAvatarPreviewUrl);
        }

        pendingAvatarFile = file;
        pendingAvatarPreviewUrl = URL.createObjectURL(file);
        if (dom.avatarPreview) {
          dom.avatarPreview.src = pendingAvatarPreviewUrl;
        }
        markUnsaved(true);
        setStatusMessage("Profile picture preview updated. Click Save Changes to apply in this session.", "");
      });
    }

    if (dom.form) {
      dom.form.addEventListener("input", (event) => {
        if (!isEditing) return;
        const target = event.target;
        if (!target || !target.id) return;
        if (!HEALTH_FIELD_IDS.has(target.id)) {
          updateProfileCompletion(getProfileData());
        }
        markUnsaved(true);
      });

      dom.form.addEventListener("change", () => {
        if (!isEditing) return;
        markUnsaved(true);
      });
    }
  }

  function openConfirmModal({ title, message, actionKey }) {
    pendingConfirmAction = actionKey;
    if (dom.confirmModalTitle) dom.confirmModalTitle.textContent = title;
    if (dom.confirmModalMessage) dom.confirmModalMessage.textContent = message;
    if (dom.confirmModal) dom.confirmModal.hidden = false;
  }

  function closeConfirmModal() {
    pendingConfirmAction = null;
    if (dom.confirmModal) dom.confirmModal.hidden = true;
  }

  function handleConfirmedAction(actionKey) {
    // Do NOT simulate successful deletion, export, or AI memory wipe before backend is connected.
    // TODO [Supabase / Auth Integration]: Wire real backend endpoints for each action.
    if (actionKey === "clear_ai_memory") {
      setStatusMessage(
        "AI Memory wipe is not active yet — Supabase backend connection is required before clearing stored AI memory.",
        "error"
      );
    } else if (actionKey === "delete_account") {
      setStatusMessage(
        "Account deletion is not active yet — Supabase Auth and backend deletion policies must be connected first.",
        "error"
      );
    } else if (actionKey === "logout") {
      setStatusMessage(
        "Logout is pending Supabase Auth session integration (see js/auth.js).",
        ""
      );
    } else if (actionKey === "delete_ai_conclusion") {
      setStatusMessage(
        "Deleting AI conclusions is not active yet until Supabase ai_memory is connected.",
        "error"
      );
    }
  }

  function setupModalsAndActions() {
    if (dom.editBtn) {
      dom.editBtn.addEventListener("click", () => {
        snapshotBeforeEdit = structuredClone(currentProfile);
        setEditableMode(true);
        setStatusMessage("Editing enabled for User Data fields.", "");
      });
    }

    if (dom.saveBtn) {
      dom.saveBtn.addEventListener("click", () => {
        saveProfile();
      });
    }

    if (dom.cancelBtn) {
      dom.cancelBtn.addEventListener("click", () => {
        cancelProfileChanges();
      });
    }

    if (dom.viewAiAnalysisBtn) {
      dom.viewAiAnalysisBtn.addEventListener("click", () => {
        if (dom.aiModalBody) {
          dom.aiModalBody.innerHTML =
            "<p>Your AI coach is still getting to know you. Complete more training sessions to unlock personalized insights.</p><p>Once connected to Supabase and the backend AI service, detailed session analyses, pacing guidance, and marathon readiness notes will appear here.</p>";
        }
        if (dom.aiModal) dom.aiModal.hidden = false;
      });
    }

    if (dom.aiModalClose) dom.aiModalClose.addEventListener("click", () => { if (dom.aiModal) dom.aiModal.hidden = true; });
    if (dom.aiModalDone) dom.aiModalDone.addEventListener("click", () => { if (dom.aiModal) dom.aiModal.hidden = true; });

    if (dom.viewFullStatsBtn) {
      dom.viewFullStatsBtn.addEventListener("click", () => {
        setStatusMessage("Full Statistics (statistics.html) will be available in a future update.", "");
      });
    }

    if (dom.changePasswordBtn) {
      dom.changePasswordBtn.addEventListener("click", () => {
        setStatusMessage("Password changes require Supabase Authentication integration and are not simulated here.", "");
      });
    }

    if (dom.exportDataBtn) {
      dom.exportDataBtn.addEventListener("click", () => {
        setStatusMessage("Data export is not yet active — backend export from Supabase will be connected later.", "");
      });
    }

    if (dom.clearAiMemoryBtn) {
      dom.clearAiMemoryBtn.addEventListener("click", () => {
        openConfirmModal({
          title: "Clear AI Memory",
          message: "Are you sure you want to request clearing your AI coach memory? No data will be altered until backend integration is connected.",
          actionKey: "clear_ai_memory"
        });
      });
    }

    if (dom.deleteAccountBtn) {
      dom.deleteAccountBtn.addEventListener("click", () => {
        openConfirmModal({
          title: "Delete Account",
          message: "Are you sure you want to request permanent account deletion? This action is not active until Supabase backend integration is connected.",
          actionKey: "delete_account"
        });
      });
    }

    if (dom.logoutBtn) {
      dom.logoutBtn.addEventListener("click", () => {
        openConfirmModal({
          title: "Logout",
          message: "Do you want to log out of your current session?",
          actionKey: "logout"
        });
      });
    }

    if (dom.confirmModalClose) dom.confirmModalClose.addEventListener("click", closeConfirmModal);
    if (dom.confirmModalCancel) dom.confirmModalCancel.addEventListener("click", closeConfirmModal);
    if (dom.confirmModalAccept) {
      dom.confirmModalAccept.addEventListener("click", () => {
        const action = pendingConfirmAction;
        closeConfirmModal();
        if (action) handleConfirmedAction(action);
      });
    }

    // Prevent navigation to unimplemented future routes while keeping links/buttons present
    document.querySelectorAll("[data-future-route]").forEach((el) => {
      el.addEventListener("click", (event) => {
        event.preventDefault();
        const route = el.getAttribute("data-future-route") || "upcoming page";
        setStatusMessage(`"${route}" is planned as a future page and is not available yet.`, "");
      });
    });

    window.addEventListener("beforeunload", (event) => {
      if (!hasUnsavedChanges) return;
      event.preventDefault();
      event.returnValue = "";
    });
  }

  async function initProfilePage() {
    cacheDom();
    setupAccordions();
    setupChips();
    setupSwitches();
    setupSlidersAndInputs();
    setupModalsAndActions();

    await loadProfile();
    await loadStatistics();
    await loadAIProfile();
  }

  // Expose required functions on window for modular integration
  window.loadProfile = loadProfile;
  window.saveProfile = saveProfile;
  window.loadStatistics = loadStatistics;
  window.loadAIProfile = loadAIProfile;
  window.updateProfileCompletion = updateProfileCompletion;
  window.getProfileData = getProfileData;
  window.populateProfileForm = populateProfileForm;
  window.validateProfile = validateProfile;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initProfilePage);
  } else {
    initProfilePage();
  }
})();