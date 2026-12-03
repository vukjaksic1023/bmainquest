
"use strict";

const $ = (id) => document.getElementById(id);

const form = $("auth-form");
const loginTab = $("login-tab");
const signupTab = $("signup-tab");
const switchMode = $("switch-mode");

const password = $("password");
const fullName = $("full-name");
const confirmPassword = $("confirm-password");

const submit = $("submit-button");
const statusMessage = $("status");

let mode = "login";
let busy = false;


// STATUS MESSAGE

function showStatus(message, type = "") {

    statusMessage.textContent = message;
    statusMessage.className = `status ${type}`;
    statusMessage.hidden = !message;

}


// SWITCH BETWEEN LOGIN AND SIGNUP

function setMode(nextMode) {

    if (busy) return;

    mode = nextMode;

    const signup = mode === "signup";

    loginTab.classList.toggle("active", !signup);
    signupTab.classList.toggle("active", signup);

    loginTab.setAttribute(
        "aria-pressed",
        String(!signup)
    );

    signupTab.setAttribute(
        "aria-pressed",
        String(signup)
    );

    $("name-field").hidden = !signup;
    $("confirm-field").hidden = !signup;
    $("password-hint").hidden = !signup;

    fullName.disabled = confirmPassword.disabled = !signup;
    fullName.required = confirmPassword.required = signup;

    password.autocomplete = signup
        ? "new-password"
        : "current-password";

    if (signup) {

        password.minLength = 8;

    } else {

        password.removeAttribute("minlength");

    }

    password.value = "";
    confirmPassword.value = "";

    password.type = "password";

    $("toggle-password").textContent = "Show";

    $("toggle-password").setAttribute(
        "aria-label",
        "Show password"
    );

    $("toggle-password").setAttribute(
        "aria-pressed",
        "false"
    );

    $("form-title").textContent = signup
        ? "Start your journey."
        : "Welcome back.";

    $("form-description").textContent = signup
        ? "Create your account and take the first step."
        : "Log in to continue your running journey.";

    $("switch-label").textContent = signup
        ? "Already a member?"
        : "New to BMainQuest?";

    switchMode.textContent = signup
        ? "Log in"
        : "Create an account";

    submit.textContent = signup
        ? "Create account →"
        : "Log in →";

    showStatus("");

}


// LOADING STATE

function setBusy(value) {

    busy = value;

    submit.disabled = value;
    loginTab.disabled = value;
    signupTab.disabled = value;
    switchMode.disabled = value;

    form.setAttribute("aria-busy", String(value));

    submit.textContent = value
        ? "Please wait…"
        : mode === "signup"
            ? "Create account →"
            : "Log in →";

}


// BUTTON EVENTS

loginTab.addEventListener("click", () => {

    setMode("login");

});

signupTab.addEventListener("click", () => {

    setMode("signup");

});

switchMode.addEventListener("click", () => {

    setMode(
        mode === "login" ? "signup" : "login"
    );

});


// SHOW OR HIDE PASSWORD

$("toggle-password").addEventListener("click", () => {

    const visible = password.type === "password";

    password.type = visible
        ? "text"
        : "password";

    $("toggle-password").textContent = visible
        ? "Hide"
        : "Show";

    $("toggle-password").setAttribute(
        "aria-label",
        visible ? "Hide password" : "Show password"
    );

    $("toggle-password").setAttribute(
        "aria-pressed",
        String(visible)
    );

});


// REDIRECT TO HOME PAGE

function goHome() {

    window.location.replace("home.html");

}


// ERROR HANDLING

function friendlyError(error) {

    switch (error.code) {

        case "invalid_credentials":

            return "Incorrect email or password.";

        case "email_not_confirmed":

            return "Please confirm your email before logging in.";

        case "over_email_send_rate_limit":

            return "Too many email requests. Please try again later.";

        case "weak_password":

            return "Choose a stronger password.";

        case "user_already_exists":

            return "Unable to create this account. Try logging in.";

        default:

            return "Unable to complete the request. Please check your connection and try again.";

    }

}


// FORM SUBMISSION

form.addEventListener("submit", async (event) => {

    event.preventDefault();

    if (busy) return;

    showStatus("");

    if (!db) {

        showStatus(
            "Authentication is not configured yet. Add your Supabase URL and public key to js/config.js.",
            "error"
        );

        return;

    }

    const email = $("email").value.trim();
    const pass = password.value;

    const signup = mode === "signup";

    if (signup && !fullName.value.trim()) {

        showStatus("Please enter your name.", "error");

        return;

    }

    if (signup && pass !== confirmPassword.value) {

        showStatus("Passwords do not match.", "error");

        return;

    }

    setBusy(true);

    try {

        if (signup) {

            // REGISTER NEW USER

            const { data, error } = await db.auth.signUp({

                email,

                password: pass,

                options: {

                    data: {

                        full_name: fullName.value.trim()

                    },

                    emailRedirectTo: new URL(
                        "index.html",
                        location.href
                    ).href

                }

            });

            if (error) throw error;

            if (data.session) {

                goHome();

                return;

            }

            setBusy(false);

            setMode("login");

            showStatus(
                "If registration is available for this address, check your inbox for a confirmation link. Then log in.",
                "success"
            );

        } else {

            // LOGIN EXISTING USER

            const { error } =
                await db.auth.signInWithPassword({

                    email,

                    password: pass

                });

            if (error) throw error;

            goHome();

        }

    } catch (error) {

        showStatus(
            friendlyError(error),
            "error"
        );

    } finally {

        setBusy(false);

    }

});


// RESTORE EXISTING SESSION

(async () => {

    if (!db) {

        setBusy(false);

        return;

    }

    setBusy(true);

    try {

        const { data, error } =
            await db.auth.getSession();

        if (!error && data.session) {

            goHome();

        }

    } catch {

        // Login remains available if session restoration fails.

    } finally {

        setBusy(false);

    }

})();
