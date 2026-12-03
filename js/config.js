
// Supabase configuration

const SUPABASE_URL =
    "https://YOUR_PROJECT_REF.supabase.co";

const SUPABASE_PUBLISHABLE_KEY =
    "YOUR_PUBLISHABLE_KEY";

let db = null;

if (
    window.supabase &&
    !SUPABASE_URL.includes("YOUR_PROJECT_REF") &&
    !SUPABASE_PUBLISHABLE_KEY.includes("YOUR_PUBLISHABLE_KEY")
) {

    try {

        db = window.supabase.createClient(
            SUPABASE_URL,
            SUPABASE_PUBLISHABLE_KEY
        );

    } catch (error) {

        console.error(
            "Supabase configuration failed:",
            error.message
        );

    }
}
