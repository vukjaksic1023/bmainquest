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

    $("toggle-password").textContent = "Prikaži";

    $("toggle-password").setAttribute(
        "aria-label",
        "Prikaži lozinku"
    );

    $("toggle-password").setAttribute(
        "aria-pressed",
        "false"
    );

    $("form-title").textContent = signup
        ? "Započni svoje putovanje."
        : "Dobro došao ponovo.";

    $("form-description").textContent = signup
        ? "Napravi nalog i napravi prvi korak."
        : "Prijavi se i nastavi svoj put do cilja.";

    $("switch-label").textContent = signup
        ? "Već imaš nalog?"
        : "Novi si na BMainQuest-u?";

    switchMode.textContent = signup
        ? "Prijavi se"
        : "Napravi nalog";

    submit.textContent = signup
        ? "Napravi nalog →"
        : "Prijavi se →";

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
        ? "Učitavanje…"
        : mode === "signup"
            ? "Napravi nalog →"
            : "Prijavi se →";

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
        ? "Sakrij"
        : "Prikaži";

    $("toggle-password").setAttribute(
        "aria-label",
        visible ? "Sakrij lozinku" : "Prikaži lozinku"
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

            return "Netačna imejl adresa ili lozinka.";

        case "email_not_confirmed":

            return "Potvrdi svoju imejl adresu pre prijavljivanja.";

        case "over_email_send_rate_limit":

            return "Previše zahteva za slanje imejlova. Pokušaj ponovo kasnije.";

        case "weak_password":

            return "Izaberi sigurniju lozinku.";

        case "user_already_exists":

            return "Nije moguće kreirati ovaj nalog. Pokušaj da se prijaviš.";

        default:

            return "Nije moguće izvršiti zahtev. Proveri internet vezu i pokušaj ponovo.";

    }

}


// FORM SUBMISSION

form.addEventListener("submit", async (event) => {

    event.preventDefault();

    if (busy) return;

    showStatus("");

    if (!db) {

        showStatus(
            "Autentifikacija još nije podešena. Dodaj Supabase URL i javni ključ u js/config.js.",
            "error"
        );

        return;

    }

    const email = $("email").value.trim();
    const pass = password.value;

    const signup = mode === "signup";

    if (signup && !fullName.value.trim()) {

        showStatus("Unesi svoje ime i prezime.", "error");

        return;

    }

    if (signup && pass !== confirmPassword.value) {

        showStatus("Lozinke se ne podudaraju.", "error");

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
                "Ako je registracija dostupna za ovu adresu, proveri svoje prijemno sanduče i potvrdi imejl adresu putem poslatog linka. Zatim se prijavi.",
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
