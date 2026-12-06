// Supabase configuration

const SUPABASE_URL = "https://iqrcbhqwkvuozuuawecj.supabase.co";

const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_uaqETDQRh9LBvTRE8u6IWA_caZMiTPI";

let db = null;

if (
    window.supabase &&
    SUPABASE_URL.startsWith("https://") &&
    SUPABASE_PUBLISHABLE_KEY.startsWith("sb_publishable_")
) {
    try {
        db = window.supabase.createClient(
            SUPABASE_URL,
            SUPABASE_PUBLISHABLE_KEY
        );

        console.log("Supabase client initialized.");

    } catch (error) {
        console.error(
            "Supabase configuration failed:",
            error.message
        );
    }
} else {
    console.error("Supabase configuration is missing or invalid.");
}
