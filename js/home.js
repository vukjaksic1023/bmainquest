
"use strict";

const homeStatus = document.getElementById("home-status");

const homeContent = document.getElementById("home-content");

const logout = document.getElementById("logout");


// CHECK USER SESSION

(async () => {

    if (!db) {

        location.replace("index.html");

        return;

    }

    try {

        const { data, error } =
            await db.auth.getUser();

        if (error || !data.user) {

            location.replace("index.html");

            return;

        }

        const name =
            data.user.user_metadata?.full_name;

        document.getElementById("welcome").textContent =
            `Welcome, ${name || "runner"}.`;

        homeStatus.hidden = true;

        homeContent.hidden = false;

    } catch {

        homeStatus.textContent =
            "Unable to verify your session. Please reload or return to the login page.";

    }

})();


// LOG OUT

logout.addEventListener("click", async () => {

    logout.disabled = true;

    try {

        const { error } =
            await db.auth.signOut();

        if (error) throw error;

        location.replace("index.html");

    } catch {

        homeStatus.hidden = false;

        homeStatus.textContent =
            "Unable to log out. Please try again.";

        logout.disabled = false;

    }

});
