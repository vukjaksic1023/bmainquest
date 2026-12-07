"use strict";

(() => {

    // CONFIGURATION

    const MAX_MESSAGE_LENGTH = 2000;
    const MAX_HISTORY_MESSAGES = 6;
    const MAX_CONVERSATIONS = 50;
    const MESSAGE_PAGE_SIZE = 200;
    const MAX_MEMORY_ITEMS = 100;

    let currentUser = null;
    let isSending = false;
    let isHistoryBusy = false;
    let archiveReadOnly = false;

    let conversationHistory = [];
    let conversations = [];
    let memoryItems = [];

    let activeConversationId = null;
    let memoryProposalActions = null;
    let pendingRequest = null;

    const MEMORY_LABELS = Object.freeze({
        endurance: "Izdržljivost",
        speed: "Brzina",
        pacing: "Tempo",
        consistency: "Kontinuitet treninga",
        training_preference: "Preferencije treninga",
        goal_progress: "Napredak ka cilju",
        general: "Opšte informacije"
    });

    const ALLOWED_MEMORY_PROPOSALS = Object.freeze({
        training_time_morning:
            "Zapamti da preferiram jutarnje treninge.",

        training_time_afternoon:
            "Zapamti da preferiram popodnevne treninge.",

        training_time_evening:
            "Zapamti da preferiram večernje treninge.",

        training_time_flexible:
            "Zapamti da nemam određeno vreme treninga.",

        running_surface_asphalt:
            "Zapamti da preferiram trčanje po asfaltu.",

        running_surface_track:
            "Zapamti da preferiram trčanje na atletskoj stazi.",

        running_surface_trail:
            "Zapamti da preferiram trčanje u prirodi.",

        running_surface_treadmill:
            "Zapamti da preferiram trčanje na traci.",

        training_style_solo:
            "Zapamti da preferiram samostalne treninge.",

        training_style_group:
            "Zapamti da preferiram treninge u grupi."
    });

    // DOM ELEMENTS

    const elements = {
        content: document.getElementById("coach-content"),
        status: document.getElementById("coach-status"),

        connection: document.getElementById("coach-connection"),
        connectionText: document.getElementById("connection-text"),

        messages: document.getElementById("chat-messages"),
        form: document.getElementById("chat-form"),
        input: document.getElementById("chat-input"),

        sendButton: document.getElementById("send-message"),
        newChatButton: document.getElementById("new-chat"),

        suggestedPrompts: document.getElementById("suggested-prompts"),
        promptButtons: document.querySelectorAll(".prompt-button"),

        typingIndicator: document.getElementById("typing-indicator"),
        error: document.getElementById("chat-error"),

        characterCount: document.getElementById("character-count"),

        historyPanel: document.getElementById("conversation-history"),
        historyStatus: document.getElementById("conversation-history-status"),
        conversationList: document.getElementById("conversation-list"),
        refreshButton: document.getElementById("refresh-conversations"),
        conversationTitle: document.getElementById("chat-conversation-title"),

        memoryList: document.getElementById("memory-list"),
        memoryStatus: document.getElementById("memory-status"),
        memoryPrivacyStatus: document.getElementById("memory-privacy-status"),
        refreshMemoryButton: document.getElementById("refresh-memory"),
        clearMemoryButton: document.getElementById("clear-memory")
    };

    // INITIALIZATION

    async function initialize() {

        bindEvents();
        setControls();

        if (typeof db === "undefined" || !db) {

            showPageStatus(
                "Veza sa bazom podataka nije dostupna.",
                true
            );

            setConnection("offline", "Nije povezano");
            return;
        }

        try {

            const {
                data: { user },
                error
            } = await db.auth.getUser();

            if (error || !user) {
                window.location.replace("index.html");
                return;
            }

            currentUser = user;

            db.auth.onAuthStateChange((event, session) => {

                const accountChanged =
                    session?.user?.id &&
                    currentUser?.id !== session.user.id;

                if (event === "SIGNED_OUT" || accountChanged) {

                    currentUser = null;
                    activeConversationId = null;
                    archiveReadOnly = false;
                    pendingRequest = null;

                    conversations = [];
                    memoryItems = [];

                    clearConversationMemory();

                    elements.memoryList.replaceChildren();
                    elements.messages.replaceChildren();
                    elements.conversationList.replaceChildren();

                    setMemoryPrivacyStatus(
                        "Provera podešavanja memorije…"
                    );

                    setMemoryStatus("");

                    elements.input.value = "";
                    elements.content.hidden = true;

                    setControls();

                    window.location.replace("index.html");
                }
            });

            elements.status.hidden = true;
            elements.content.hidden = false;

            setConnection("online", "Sesija potvrđena");

            updateCharacterCount();
            resizeInput();

            isHistoryBusy = true;
            setControls();

            try {

                await loadConversations();

                if (currentUser) {
                    await loadMemory();
                }

            } finally {

                isHistoryBusy = false;
                setControls();
            }

        } catch {

            showPageStatus(
                "Došlo je do greške prilikom učitavanja AI trenera.",
                true
            );

            setConnection(
                "offline",
                "Greška pri povezivanju"
            );
        }
    }

    // EVENT LISTENERS

    function bindEvents() {

        elements.form.addEventListener("submit", (event) => {
            event.preventDefault();
            sendMessage();
        });

        elements.input.addEventListener("input", () => {
            updateCharacterCount();
            resizeInput();
            setControls();
        });

        elements.input.addEventListener("keydown", (event) => {

            if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.isComposing
            ) {

                event.preventDefault();

                if (!elements.sendButton.disabled) {
                    sendMessage();
                }
            }
        });

        elements.promptButtons.forEach((button) => {

            button.addEventListener("click", () => {

                if (
                    isSending ||
                    isHistoryBusy ||
                    archiveReadOnly ||
                    !currentUser
                ) {
                    return;
                }

                const prompt = button.dataset.prompt;

                if (!prompt) return;

                elements.input.value = prompt;

                updateCharacterCount();
                resizeInput();
                setControls();

                elements.input.focus();
            });
        });

        elements.newChatButton.addEventListener(
            "click",
            resetChat
        );

        elements.refreshButton.addEventListener(
            "click",
            refreshConversations
        );

        elements.refreshMemoryButton.addEventListener(
            "click",
            refreshMemory
        );

        elements.clearMemoryButton.addEventListener(
            "click",
            clearAllMemory
        );
    }

    // PAGE AND CONNECTION STATUS

    function showPageStatus(message, isError = false) {

        elements.status.textContent = message;
        elements.status.hidden = false;

        elements.status.style.color = isError
            ? "var(--error, #ff8585)"
            : "var(--muted)";
    }

    function setConnection(state, message) {

        elements.connection.classList.remove(
            "is-online",
            "is-offline",
            "is-busy"
        );

        if (state) {
            elements.connection.classList.add(`is-${state}`);
        }

        elements.connectionText.textContent = message;
    }

    function setHistoryStatus(message, isError = false) {

        elements.historyStatus.textContent = message;
        elements.historyStatus.hidden = !message;

        elements.historyStatus.classList.toggle(
            "is-error",
            isError
        );
    }

    // INPUT CONTROLS

    function setControls() {

        const available =
            Boolean(currentUser) &&
            !isSending &&
            !isHistoryBusy;

        const canSend =
            available && !archiveReadOnly;

        const message = elements.input.value.trim();

        elements.input.disabled = !canSend;

        elements.sendButton.disabled =
            !canSend ||
            message.length === 0 ||
            message.length > MAX_MESSAGE_LENGTH;

        elements.newChatButton.disabled = !available;
        elements.refreshButton.disabled = !available;
        elements.refreshMemoryButton.disabled = !available;

        elements.clearMemoryButton.hidden =
            memoryItems.length === 0;

        elements.clearMemoryButton.disabled =
            !available || memoryItems.length === 0;

        elements.memoryList
            .querySelectorAll("button")
            .forEach((button) => {
                button.disabled = !available;
            });

        elements.promptButtons.forEach((button) => {
            button.disabled = !canSend;
        });

        elements.conversationList
            .querySelectorAll("button")
            .forEach((button) => {
                button.disabled = !available;
            });

        if (memoryProposalActions) {

            memoryProposalActions
                .querySelectorAll("button")
                .forEach((button) => {
                    button.disabled = !canSend;
                });
        }
    }

    // CHARACTER COUNTER AND TEXTAREA

    function updateCharacterCount() {

        const length = elements.input.value.length;

        elements.characterCount.textContent =
            `${length} / ${MAX_MESSAGE_LENGTH}`;

        elements.characterCount.classList.toggle(
            "is-limit",
            length >= MAX_MESSAGE_LENGTH
        );
    }

    function resizeInput() {

        elements.input.style.height = "auto";

        const height = Math.min(
            elements.input.scrollHeight,
            160
        );

        elements.input.style.height =
            `${Math.max(height, 44)}px`;
    }

    // VALIDATION

    function validateMessage(message) {

        if (typeof message !== "string") {
            return "Poruka mora biti tekst.";
        }

        if (!message.trim()) {
            return "Poruka ne sme biti prazna.";
        }

        if (message.length > MAX_MESSAGE_LENGTH) {
            return "Poruka može sadržati najviše 2000 karaktera.";
        }

        return null;
    }

    function isValidUuid(value) {

        return (
            typeof value === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
        );
    }

    function isCurrentUser(userId) {
        return currentUser?.id === userId;
    }

    // SECURE REQUEST IDENTIFIERS

    function generateRequestId() {

        if (
            typeof globalThis.crypto?.randomUUID === "function"
        ) {
            return globalThis.crypto.randomUUID();
        }

        if (
            typeof globalThis.crypto?.getRandomValues !== "function"
        ) {
            throw new Error(
                "Secure random generator unavailable"
            );
        }

        const bytes = new Uint8Array(16);

        globalThis.crypto.getRandomValues(bytes);

        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;

        const hex = Array.from(
            bytes,
            (value) => value.toString(16).padStart(2, "0")
        ).join("");

        return [
            hex.slice(0, 8),
            hex.slice(8, 12),
            hex.slice(12, 16),
            hex.slice(16, 20),
            hex.slice(20, 32)
        ].join("-");
    }

    function prepareRequest(message) {

        if (
            pendingRequest &&
            pendingRequest.userId === currentUser.id &&
            pendingRequest.conversationId === activeConversationId &&
            pendingRequest.message === message
        ) {
            return pendingRequest;
        }

        pendingRequest = {
            id: generateRequestId(),
            userId: currentUser.id,
            conversationId: activeConversationId,
            message: message,
            history: activeConversationId
                ? []
                : conversationHistory.slice(-MAX_HISTORY_MESSAGES)
        };

        return pendingRequest;
    }

    // SAFE MESSAGE FORMATTING

    function formatAssistantMessage(container, message) {

        const parts = message.split(/(\*\*[^*]+\*\*)/g);

        parts.forEach((part) => {

            if (
                part.startsWith("**") &&
                part.endsWith("**") &&
                part.length > 4
            ) {

                const strong =
                    document.createElement("strong");

                strong.textContent = part.slice(2, -2);

                container.appendChild(strong);

            } else {

                container.appendChild(
                    document.createTextNode(part)
                );
            }
        });
    }

    // MESSAGE RENDERING

    function addMessage(role, message, scroll = true) {

        const isUser = role === "user";

        const article = document.createElement("article");

        article.className = isUser
            ? "message message--user"
            : "message message--assistant";

        const avatar = document.createElement("div");

        avatar.className = "message-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = isUser ? "TI" : "AI";

        const content = document.createElement("div");
        content.className = "message-content";

        const author = document.createElement("span");

        author.className = "message-author";
        author.textContent = isUser
            ? "Ti"
            : "BMainQuest AI";

        const bubble = document.createElement("div");

        bubble.className = "message-bubble";

        if (isUser) {
            bubble.textContent = message;
        } else {
            formatAssistantMessage(bubble, message);
        }

        content.appendChild(author);
        content.appendChild(bubble);

        article.appendChild(avatar);
        article.appendChild(content);

        elements.messages.appendChild(article);

        if (scroll) {
            scrollToLatestMessage();
        }

        return article;
    }

    function scrollToLatestMessage() {

        elements.messages.scrollTop =
            elements.messages.scrollHeight;
    }

    // TYPING INDICATOR

    function setTyping(active) {

        elements.typingIndicator.hidden = !active;

        if (active) {

            setConnection(
                "busy",
                "Generisanje odgovora…"
            );

            scrollToLatestMessage();
        }
    }

    // ERROR HANDLING

    function showError(message) {

        elements.error.textContent = message;
        elements.error.hidden = false;
    }

    function clearError() {

        elements.error.textContent = "";
        elements.error.hidden = true;
    }

    async function getRequestErrorDetails(error) {

        const status =
            error?.context?.status ?? null;

        let code = null;

        try {

            const context = error?.context;

            if (typeof context?.json === "function") {

                const response =
                    typeof context.clone === "function"
                        ? context.clone()
                        : context;

                const data = await response.json();

                if (typeof data?.error === "string") {
                    code = data.error;
                }
            }

        } catch {

            // Use HTTP status if the error body
            // cannot be decoded.
        }

        return { status, code };
    }

    function getRequestErrorMessage(details) {

        const { status, code } = details;

        switch (code) {

            // PRIVACY SETTINGS CHANGED

            case "Privacy settings changed":

                return (
                    "Podešavanja privatnosti su promenjena. " +
                    "Proveri podešavanja profila i pokušaj ponovo."
                );

            // HTTP BODY SIZE LIMIT

            case "Request body too large":

                return (
                    "Zahtev je prevelik. " +
                    "Pokreni novi razgovor i pokušaj ponovo."
                );

            // PERSONAL DAILY LIMIT

            case "daily_limit":

                return (
                    "Dostigao si ograničenje od 15 zahteva " +
                    "u poslednja 24 sata. Pokušaj ponovo " +
                    "kada se oslobodi tvoja dnevna kvota."
                );

            // GLOBAL DAILY LIMIT

            case "global_daily_limit":

                return (
                    "Dostignuto je zajedničko ograničenje od 50 zahteva " +
                    "u poslednja 24 sata za celu aplikaciju. " +
                    "Pokušaj ponovo kada se oslobodi globalna kvota."
                );

            case "request_in_progress":

                return (
                    "Jedan zahtev je već u obradi. " +
                    "Sačekaj da se završi pre ponovnog slanja."
                );

            case "duplicate_request":

                return (
                    "Ovaj zahtev je već evidentiran. " +
                    "Ponovno izvršavanje je sprečeno. " +
                    "Osveži istoriju razgovora i AI memoriju " +
                    "da proveriš da li je prethodni zahtev obrađen. " +
                    "Ako želiš novi zahtev, najpre proveri ishod prethodnog, " +
                    "pa pokreni novi razgovor ili pošalji drugačiju poruku."
                );

            case "Invalid request ID":

                return (
                    "Identifikator zahteva nije ispravan. " +
                    "Osveži stranicu i proveri verziju aplikacije."
                );

            case "Request protection unavailable":

                return (
                    "Bezbednosna provera trenutno nije dostupna. " +
                    "Zahtev nije nastavljen ka AI modelu."
                );
        }

        switch (status) {

            case 400:

                return "Poruka nije ispravna. Proveri unos.";

            case 401:

                return "Tvoja sesija je istekla. Prijavi se ponovo.";

            case 403:

                return (
                    "AI trener je dostupan registrovanim korisnicima. " +
                    "Proveri svoj nalog i ponovo se prijavi."
                );

            case 404:

                return (
                    "Razgovor više nije dostupan. " +
                    "Pokreni novi razgovor."
                );

            case 409:

                return (
                    "Zahtev je već evidentiran ili je drugi " +
                    "zahtev još u obradi."
                );

            case 429:

                return (
                    "Dostignuto je ograničenje zahteva. " +
                    "Pokušaj ponovo kasnije."
                );

            case 500:
            case 502:
            case 503:
            case 504:

                return (
                    "AI trener trenutno nije dostupan. " +
                    "Proveri istoriju pre ponovnog slanja."
                );

            default:

                return (
                    "Nije moguće potvrditi odgovor AI trenera. " +
                    "Proveri internet vezu i istoriju razgovora."
                );
        }
    }

    // SHORT-TERM MEMORY

    function rememberConversation(
        userMessage,
        assistantMessage,
        memoryEnabled
    ) {

        if (memoryEnabled !== true) {
            clearConversationMemory();
            return;
        }

        conversationHistory.push({
            role: "user",
            content: userMessage
                .trim()
                .slice(0, MAX_MESSAGE_LENGTH)
        });

        conversationHistory.push({
            role: "assistant",
            content: assistantMessage
                .trim()
                .slice(0, MAX_MESSAGE_LENGTH)
        });

        conversationHistory = conversationHistory.slice(
            -MAX_HISTORY_MESSAGES
        );
    }

    function clearConversationMemory() {

        conversationHistory = [];

        clearMemoryProposal();
    }

    // CONVERSATION TITLE AND DATE

    function setConversationTitle(title) {

        const safeTitle =
            typeof title === "string" && title.trim()
                ? title.trim()
                : "Tvoj partner za trčanje";

        elements.conversationTitle.textContent = safeTitle;
        elements.conversationTitle.title = safeTitle;
    }

    function formatConversationDate(value) {

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return "Nepoznat datum";
        }

        return new Intl.DateTimeFormat("sr-Latn-RS", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    }

    // SVG ICONS

    function createIcon(type) {

        const namespace =
            "http://www.w3.org/2000/svg";

        const svg = document.createElementNS(
            namespace,
            "svg"
        );

        svg.setAttribute("width", "18");
        svg.setAttribute("height", "18");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.7");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");

        const paths = type === "delete"
            ? [
                "M3 6h18",
                "M8 6V4h8v2",
                "M19 6l-1 14H6L5 6",
                "M10 10v6",
                "M14 10v6"
            ]
            : [
                "M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"
            ];

        paths.forEach((value) => {

            const path = document.createElementNS(
                namespace,
                "path"
            );

            path.setAttribute("d", value);

            svg.appendChild(path);
        });

        return svg;
    }

    // RENDER CONVERSATION LIST

    function renderConversations() {

        elements.conversationList.replaceChildren();

        conversations.forEach((conversation) => {

            const item = document.createElement("li");

            item.className = "conversation-item";

            const isActive =
                conversation.id === activeConversationId;

            item.classList.toggle(
                "is-active",
                isActive
            );

            const openButton =
                document.createElement("button");

            openButton.type = "button";
            openButton.className =
                "conversation-open-button";

            if (isActive) {
                openButton.setAttribute(
                    "aria-current",
                    "true"
                );
            }

            const title =
                conversation.title || "Novi razgovor";

            openButton.title = title;

            const icon = document.createElement("span");

            icon.className = "conversation-icon";

            icon.appendChild(
                createIcon("message")
            );

            const info = document.createElement("span");

            info.className = "conversation-info";

            const titleElement =
                document.createElement("span");

            titleElement.className =
                "conversation-title";

            titleElement.textContent = title;

            const dateElement =
                document.createElement("span");

            dateElement.className =
                "conversation-date";

            dateElement.textContent =
                formatConversationDate(
                    conversation.updated_at
                );

            info.appendChild(titleElement);
            info.appendChild(dateElement);

            openButton.appendChild(icon);
            openButton.appendChild(info);

            openButton.addEventListener("click", () => {
                openConversation(conversation.id);
            });

            const deleteButton =
                document.createElement("button");

            deleteButton.type = "button";

            deleteButton.className =
                "conversation-delete-button";

            deleteButton.title = "Obriši razgovor";

            deleteButton.setAttribute(
                "aria-label",
                `Obriši razgovor: ${title}`
            );

            deleteButton.appendChild(
                createIcon("delete")
            );

            deleteButton.addEventListener("click", () => {
                deleteConversation(conversation.id);
            });

            item.appendChild(openButton);
            item.appendChild(deleteButton);

            elements.conversationList.appendChild(item);
        });

        setControls();
    }

    // LOAD SAVED CONVERSATIONS

    async function loadConversations() {

        if (!currentUser) return false;

        const userId = currentUser.id;

        setHistoryStatus("Učitavanje razgovora…");

        try {

            const { data, error } = await db
                .from("ai_conversations")
                .select("id, title, created_at, updated_at")
                .eq("user_id", userId)
                .order("updated_at", {
                    ascending: false
                })
                .order("id", {
                    ascending: false
                })
                .limit(MAX_CONVERSATIONS);

            if (!isCurrentUser(userId)) return false;

            if (error) throw error;

            conversations = (data ?? []).filter(
                (item) => isValidUuid(item.id)
            );

            renderConversations();

            if (conversations.length === 0) {

                setHistoryStatus(
                    "Još nemaš sačuvanih razgovora."
                );

            } else if (
                conversations.length >= MAX_CONVERSATIONS
            ) {

                setHistoryStatus(
                    "Prikazano je 50 najnovijih razgovora."
                );

            } else {

                setHistoryStatus("");
            }

            const active = conversations.find(
                (item) =>
                    item.id === activeConversationId
            );

            if (active) {
                setConversationTitle(active.title);
            }

            return true;

        } catch (error) {

            if (!isCurrentUser(userId)) return false;

            setHistoryStatus(
                "Nije moguće učitati razgovore.",
                true
            );

            console.warn(
                "Conversation list failed:",
                error?.code ?? "request_error"
            );

            return false;
        }
    }

    async function refreshConversations() {

        if (!currentUser || isSending || isHistoryBusy) {
            return;
        }

        isHistoryBusy = true;
        setControls();

        try {

            await loadConversations();

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // LOAD CONVERSATION MESSAGES

    async function loadConversationMessages(
        conversationId,
        userId
    ) {

        const messages = [];

        let lastIndex = 0;

        while (true) {

            const { data, error } = await db
                .from("ai_messages")
                .select("role, content, message_index")
                .eq("conversation_id", conversationId)
                .eq("user_id", userId)
                .gt("message_index", lastIndex)
                .order("message_index", {
                    ascending: true
                })
                .limit(MESSAGE_PAGE_SIZE);

            if (!isCurrentUser(userId)) {
                return null;
            }

            if (error) throw error;

            const page = data ?? [];

            if (page.length === 0) {
                break;
            }

            messages.push(...page);

            const nextIndex =
                page[page.length - 1].message_index;

            if (
                !Number.isInteger(nextIndex) ||
                nextIndex <= lastIndex
            ) {

                throw new Error(
                    "Invalid message order"
                );
            }

            lastIndex = nextIndex;

            if (page.length < MESSAGE_PAGE_SIZE) {
                break;
            }
        }

        return messages.filter((item) =>

            (
                item.role === "user" ||
                item.role === "assistant"
            ) &&

            typeof item.content === "string" &&

            item.content.trim().length > 0
        );
    }

    // OPEN SAVED CONVERSATION

    async function openConversation(conversationId) {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy ||
            !isValidUuid(conversationId)
        ) {
            return;
        }

        const userId = currentUser.id;

        isHistoryBusy = true;

        setControls();
        clearError();

        setHistoryStatus(
            "Učitavanje razgovora…"
        );

        setConnection(
            "busy",
            "Učitavanje razgovora…"
        );

        try {

            const [conversationResult, privacyResult] =
                await Promise.all([

                    db
                        .from("ai_conversations")
                        .select("id, title, updated_at")
                        .eq("id", conversationId)
                        .eq("user_id", userId)
                        .maybeSingle(),

                    db
                        .from("privacy_preferences")
                        .select("ai_chat_history")
                        .eq("user_id", userId)
                        .maybeSingle()
                ]);

            if (!isCurrentUser(userId)) return;

            if (conversationResult.error) {
                throw conversationResult.error;
            }

            if (privacyResult.error) {
                throw privacyResult.error;
            }

            const conversation =
                conversationResult.data;

            if (!conversation) {

                throw new Error(
                    "Conversation unavailable"
                );
            }

            const messages =
                await loadConversationMessages(
                    conversationId,
                    userId
                );

            if (
                !isCurrentUser(userId) ||
                messages === null
            ) {
                return;
            }

            activeConversationId =
                conversation.id;

            archiveReadOnly =
                privacyResult.data?.ai_chat_history !== true;

            pendingRequest = null;

            clearConversationMemory();

            elements.messages.replaceChildren();
            elements.input.value = "";

            elements.suggestedPrompts.hidden = true;

            setConversationTitle(conversation.title);

            messages.forEach((message) => {

                addMessage(
                    message.role,
                    message.content,
                    false
                );
            });

            renderConversations();

            setHistoryStatus("");

            if (archiveReadOnly) {

                showError(
                    "Istorija je isključena. Možeš pregledati " +
                    "ili obrisati ovaj razgovor. Za dalje " +
                    "dopisivanje pokreni novi razgovor."
                );

                setConnection(
                    "online",
                    "Pregled razgovora"
                );

            } else {

                setConnection(
                    "online",
                    "Razgovor je učitan"
                );
            }

            if (
                window.matchMedia("(max-width: 900px)").matches
            ) {
                elements.historyPanel.open = false;
            }

            updateCharacterCount();
            resizeInput();
            scrollToLatestMessage();

        } catch (error) {

            if (!isCurrentUser(userId)) return;

            setHistoryStatus(
                "Nije moguće otvoriti razgovor.",
                true
            );

            setConnection(
                "online",
                "Sesija potvrđena"
            );

            showError(
                "Razgovor nije dostupan ili nije mogao biti učitan."
            );

            console.warn(
                "Conversation loading failed:",
                error?.code ?? "request_error"
            );

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // DELETE CONVERSATION

    async function deleteConversation(conversationId) {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy ||
            !isValidUuid(conversationId)
        ) {
            return;
        }

        const confirmed = window.confirm(
            "Da li želiš trajno da obrišeš ovaj razgovor " +
            "i sve njegove poruke? Ova radnja se ne može poništiti."
        );

        if (!confirmed) return;

        const userId = currentUser.id;

        isHistoryBusy = true;

        setControls();

        setHistoryStatus(
            "Brisanje razgovora…"
        );

        try {

            const { data, error } = await db
                .from("ai_conversations")
                .delete()
                .eq("id", conversationId)
                .eq("user_id", userId)
                .select("id")
                .maybeSingle();

            if (!isCurrentUser(userId)) return;

            if (error) throw error;

            if (
                !data ||
                data.id !== conversationId
            ) {

                throw new Error(
                    "Deletion not confirmed"
                );
            }

            conversations = conversations.filter(
                (item) =>
                    item.id !== conversationId
            );

            if (activeConversationId === conversationId) {
                startNewConversation();
            }

            renderConversations();

            await loadConversations();

        } catch (error) {

            if (!isCurrentUser(userId)) return;

            setHistoryStatus(
                "Brisanje razgovora nije potvrđeno.",
                true
            );

            console.warn(
                "Conversation deletion failed:",
                error?.code ?? "request_error"
            );

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // PERSISTENT CONVERSATION STATE

    function updatePersistentConversation(data, message) {

        if (data.chat_history_enabled !== true) {

            if (activeConversationId !== null) {

                archiveReadOnly = true;

                clearConversationMemory();

                showError(
                    "Istorija razgovora je isključena. " +
                    "Novi odgovor nije sačuvan. Pokreni novi " +
                    "razgovor za dalje dopisivanje."
                );
            }

            return;
        }

        if (
            data.history_saved === true &&
            isValidUuid(data.conversation_id)
        ) {

            const isNewConversation =
                activeConversationId !== data.conversation_id;

            activeConversationId =
                data.conversation_id;

            archiveReadOnly = false;

            if (isNewConversation) {

                setConversationTitle(
                    Array.from(message)
                        .slice(0, 150)
                        .join("")
                );
            }

            return;
        }

        if (data.history_save_failed === true) {

            showError(
                "AI odgovor je generisan, ali razgovor nije " +
                "sačuvan. Nesačuvane poruke možda neće biti " +
                "dostupne kao kontekst narednog odgovora."
            );

            return;
        }

        if (activeConversationId !== null) {

            archiveReadOnly = true;

            clearConversationMemory();
        }

        showError(
            "Čuvanje ovog razgovora nije potvrđeno."
        );
    }

    // SEMANTIC MEMORY PROPOSALS

    function clearMemoryProposal() {

        if (memoryProposalActions) {

            memoryProposalActions.remove();

            memoryProposalActions = null;
        }
    }

    function renderMemoryProposal(
        proposal,
        messageElement
    ) {

        clearMemoryProposal();

        if (
            !currentUser ||
            archiveReadOnly ||
            !proposal ||
            typeof proposal.key !== "string" ||
            !Object.hasOwn(
                ALLOWED_MEMORY_PROPOSALS,
                proposal.key
            )
        ) {
            return;
        }

        const command =
            ALLOWED_MEMORY_PROPOSALS[proposal.key];

        if (proposal.command !== command) {
            return;
        }

        const content = messageElement.querySelector(
            ".message-content"
        );

        if (!content) return;

        const userId = currentUser.id;

        const actions =
            document.createElement("div");

        actions.className = "prompt-grid";

        actions.setAttribute(
            "role",
            "group"
        );

        actions.setAttribute(
            "aria-label",
            "Potvrđivanje AI memorije"
        );

        const acceptButton =
            document.createElement("button");

        acceptButton.type = "button";
        acceptButton.className = "prompt-button";
        acceptButton.textContent = "✓ Zapamti";

        const rejectButton =
            document.createElement("button");

        rejectButton.type = "button";
        rejectButton.className = "prompt-button";
        rejectButton.textContent = "✕ Odbij";

        function canAct() {

            return (
                isCurrentUser(userId) &&
                !isSending &&
                !isHistoryBusy &&
                !archiveReadOnly &&
                memoryProposalActions === actions
            );
        }

        // CONFIRM MEMORY PROPOSAL

        acceptButton.addEventListener("click", () => {

            if (!canAct()) return;

            if (
                elements.input.value.trim() &&

                !window.confirm(
                    "Potvrđivanje memorije zameniće trenutni " +
                    "neposlati tekst. Želiš li da nastaviš?"
                )
            ) {
                return;
            }

            clearMemoryProposal();

            elements.input.value = command;

            updateCharacterCount();
            resizeInput();
            setControls();

            sendMessage();
        });

        // REJECT MEMORY PROPOSAL

        rejectButton.addEventListener("click", () => {

            if (!canAct()) return;

            clearMemoryProposal();

            const notice =
                document.createElement("span");

            notice.className = "message-author";

            notice.textContent =
                "Predlog nije sačuvan.";

            content.appendChild(notice);
        });

        actions.append(
            acceptButton,
            rejectButton
        );

        content.appendChild(actions);

        memoryProposalActions = actions;

        setControls();

        scrollToLatestMessage();
    }

    // SEND MESSAGE TO EDGE FUNCTION

    async function sendMessage() {

        if (
            isSending ||
            isHistoryBusy ||
            archiveReadOnly ||
            !currentUser
        ) {
            return;
        }

        clearError();

        const message =
            elements.input.value.trim();

        const validationError =
            validateMessage(message);

        if (validationError) {
            showError(validationError);
            return;
        }

        // PREPARE REQUEST ID

        let request;

        try {

            request = prepareRequest(message);

        } catch {

            showError(
                "Nije moguće kreirati bezbedan identifikator zahteva."
            );

            return;
        }

        if (!isValidUuid(request.id)) {

            pendingRequest = null;

            showError(
                "Identifikator zahteva nije ispravan."
            );

            return;
        }

        clearMemoryProposal();

        isSending = true;

        const requestingUserId =
            currentUser.id;

        const promptsWereHidden =
            elements.suggestedPrompts.hidden;

        const userMessageElement =
            addMessage("user", message);

        let responseReceived = false;

        elements.input.value = "";

        elements.suggestedPrompts.hidden = true;

        updateCharacterCount();
        resizeInput();
        setControls();
        setTyping(true);

        try {

            // AUTHENTICATED SERVER REQUEST

            const { data, error } =
                await db.functions.invoke("ai-coach", {

                    body: {

                        request_id:
                            request.id,

                        message:
                            request.message,

                        conversation_id:
                            request.conversationId,

                        history:
                            request.history
                    }
                });

            if (!isCurrentUser(requestingUserId)) {
                return;
            }

            if (error) throw error;

            // VALIDATE RESPONSE

            if (
                !data ||
                data.success !== true ||
                data.request_id !== request.id ||
                typeof data.reply !== "string" ||
                !data.reply.trim()
            ) {

                throw new Error(
                    "Invalid AI response"
                );
            }

            const reply =
                data.reply.trim();

            responseReceived = true;

            pendingRequest = null;

            const assistantMessageElement =
                addMessage(
                    "assistant",
                    reply
                );

            // UPDATE SHORT-TERM MEMORY

            rememberConversation(
                message,
                reply,
                data.memory_enabled === true &&
                data.personalized === true
            );

            // UPDATE CONVERSATION

            updatePersistentConversation(
                data,
                message
            );

            // DISPLAY MEMORY PROPOSAL

            if (
                data.long_term_memory_enabled === true &&
                data.memory_proposal
            ) {

                renderMemoryProposal(
                    data.memory_proposal,
                    assistantMessageElement
                );
            }

            // TECHNICAL LOGS

            console.info("AI Coach:", {

                request_id:
                    request.id,

                request_completed:
                    true,

                personalized:
                    data.personalized === true,

                memory_enabled:
                    data.memory_enabled === true,

                history_messages_used:
                    data.history_messages_used ?? 0,

                history_messages_retained:
                    conversationHistory.length,

                chat_history_enabled:
                    data.chat_history_enabled === true,

                history_saved:
                    data.history_saved === true,

                history_save_failed:
                    data.history_save_failed === true,

                conversation_active:
                    activeConversationId !== null,

                long_term_memory_enabled:
                    data.long_term_memory_enabled === true,

                long_term_memory_saved:
                    data.long_term_memory_saved === true,

                long_term_memory_save_failed:
                    data.long_term_memory_save_failed === true,

                long_term_memory_items_used:
                    data.long_term_memory_items_used ?? 0,

                memory_proposal_created:
                    Boolean(data.memory_proposal)
            });

            setTyping(false);

            // REFRESH MEMORY

            if (
                data.long_term_memory_saved === true
            ) {
                await loadMemory();
            }

            if (!isCurrentUser(requestingUserId)) {
                return;
            }

            // UPDATE CONNECTION STATUS

            if (archiveReadOnly) {

                setConnection(
                    "online",
                    "Pregled razgovora"
                );

            } else if (
                data.history_saved === true
            ) {

                setConnection(
                    "online",
                    "Razgovor je sačuvan"
                );

                await loadConversations();

            } else {

                setConnection(
                    "online",

                    data.personalized === true
                        ? "Personalizovani AI trener"
                        : "AI trener dostupan"
                );
            }

        } catch (error) {

            if (!isCurrentUser(requestingUserId)) {
                return;
            }

            const details =
                await getRequestErrorDetails(error);

            if (!isCurrentUser(requestingUserId)) {
                return;
            }

            if (!responseReceived) {

                // The server rejected this request
                // before contacting the AI model.
                // Allow a new request ID after a
                // confirmed privacy-related rejection.

                if (
                    details.code === "Privacy settings changed" &&
                    pendingRequest === request
                ) {
                    pendingRequest = null;
                }

                userMessageElement.remove();

                // Otherwise keep the same request ID
                // for a manual retry.

                elements.input.value = message;

                elements.suggestedPrompts.hidden =
                    promptsWereHidden;

                showError(
                    getRequestErrorMessage(details)
                );

                // PERSONAL DAILY LIMIT

                if (details.code === "daily_limit") {

                    setConnection(
                        "online",
                        "Dnevno ograničenje dostignuto"
                    );

                // GLOBAL DAILY LIMIT

                } else if (
                    details.code === "global_daily_limit"
                ) {

                    setConnection(
                        "online",
                        "Globalno ograničenje dostignuto"
                    );

                // OTHER RATE LIMITS

                } else if (
                    details.status === 429
                ) {

                    setConnection(
                        "online",
                        "Ograničenje zahteva"
                    );

                // DUPLICATE REQUEST

                } else if (
                    details.code === "duplicate_request"
                ) {

                    setConnection(
                        "online",
                        "Duplirani zahtev sprečen"
                    );

                    await loadConversations();

                    if (
                        isCurrentUser(requestingUserId)
                    ) {
                        await loadMemory();
                    }

                // CONCURRENT REQUEST

                } else if (
                    details.code === "request_in_progress" ||
                    details.status === 409
                ) {

                    setConnection(
                        "online",
                        "Drugi zahtev je u obradi"
                    );

                } else {

                    setConnection(
                        "offline",
                        "Odgovor nije dostupan"
                    );
                }

            } else {

                showError(
                    "Odgovor je primljen, ali je došlo do " +
                    "greške pri ažuriranju interfejsa."
                );

                setConnection(
                    "online",
                    "Odgovor je primljen"
                );
            }

            console.warn("AI Coach request failed:", {

                request_id:
                    request.id,

                status:
                    details.status ?? "request_error",

                protection_reason:

                    [
                        "daily_limit",
                        "global_daily_limit",
                        "duplicate_request",
                        "request_in_progress"
                    ].includes(details.code)

                        ? details.code

                        : null
            });

        } finally {

            isSending = false;

            setTyping(false);

            setControls();
            updateCharacterCount();
            resizeInput();
            scrollToLatestMessage();
        }
    }

    // START NEW CONVERSATION

    function startNewConversation() {

        activeConversationId = null;

        archiveReadOnly = false;

        pendingRequest = null;

        clearConversationMemory();

        elements.messages.replaceChildren();

        elements.input.value = "";

        elements.suggestedPrompts.hidden = false;

        clearError();

        setConversationTitle(
            "Tvoj partner za trčanje"
        );

        addMessage(

            "assistant",

            "Zdravo! Ja sam tvoj BMainQuest AI trener.\n\n" +

            "Tu sam da ti pomognem da se pripremiš za " +

            "Beogradski maraton, unaprediš svoje treninge " +

            "i ostaneš motivisan.\n\n" +

            "Kako mogu da ti pomognem danas?"
        );

        setConnection(
            "online",
            "Sesija potvrđena"
        );

        renderConversations();

        updateCharacterCount();
        resizeInput();
        setControls();
    }

    function resetChat() {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy
        ) {
            return;
        }

        startNewConversation();

        elements.input.focus();
    }

    // LONG-TERM MEMORY STATUS

    function setMemoryStatus(message, isError = false) {

        elements.memoryStatus.textContent = message;

        elements.memoryStatus.hidden = !message;

        elements.memoryStatus.classList.toggle(
            "is-error",
            isError
        );
    }

    function setMemoryPrivacyStatus(
        message,
        state = ""
    ) {

        elements.memoryPrivacyStatus.textContent =
            message;

        elements.memoryPrivacyStatus.classList.remove(
            "is-enabled",
            "is-disabled",
            "is-error"
        );

        if (state) {

            elements.memoryPrivacyStatus.classList.add(
                `is-${state}`
            );
        }
    }

    // RENDER LONG-TERM MEMORY

    function renderMemory() {

        elements.memoryList.replaceChildren();

        for (const entry of memoryItems) {

            const item =
                document.createElement("li");

            item.className = "memory-item";

            const info =
                document.createElement("div");

            info.className = "memory-info";

            const category =
                document.createElement("span");

            category.className = "memory-category";

            category.textContent =
                Object.hasOwn(
                    MEMORY_LABELS,
                    entry.category
                )
                    ? MEMORY_LABELS[entry.category]
                    : "Opšte informacije";

            const text =
                document.createElement("p");

            text.className = "memory-text";

            text.textContent = entry.content;

            const date =
                document.createElement("span");

            date.className = "memory-date";

            date.textContent =
                formatConversationDate(
                    entry.updated_at
                );

            const button =
                document.createElement("button");

            button.type = "button";

            button.className =
                "memory-delete-button";

            button.title =
                "Obriši informaciju";

            button.setAttribute(
                "aria-label",
                "Obriši informaciju: " +
                category.textContent
            );

            button.appendChild(
                createIcon("delete")
            );

            button.addEventListener("click", () => {
                deleteMemory(entry.id);
            });

            info.append(
                category,
                text,
                date
            );

            item.append(
                info,
                button
            );

            elements.memoryList.appendChild(item);
        }

        setControls();
    }

    // LOAD LONG-TERM MEMORY

    async function loadMemory() {

        if (!currentUser) return false;

        const userId = currentUser.id;

        setMemoryStatus(
            "Učitavanje memorije…"
        );

        setMemoryPrivacyStatus(
            "Provera podešavanja memorije…"
        );

        try {

            const [privacyResult, memoryResult] =
                await Promise.all([

                    db
                        .from("privacy_preferences")
                        .select(
                            "ai_personalization, ai_long_term_memory"
                        )
                        .eq("user_id", userId)
                        .maybeSingle(),

                    db
                        .from("ai_memory")
                        .select(
                            "id, category, content, updated_at"
                        )
                        .eq("user_id", userId)
                        .order("updated_at", {
                            ascending: false
                        })
                        .order("id", {
                            ascending: false
                        })
                        .limit(MAX_MEMORY_ITEMS)
                ]);

            if (!isCurrentUser(userId)) {
                return false;
            }

            // VERIFY PRIVACY PREFERENCES

            if (privacyResult.error) {

                clearMemoryProposal();

                setMemoryPrivacyStatus(
                    "Podešavanja memorije nisu proverena.",
                    "error"
                );

            } else if (
                privacyResult.data?.ai_personalization === true &&
                privacyResult.data?.ai_long_term_memory === true
            ) {

                setMemoryPrivacyStatus(
                    "Dugoročna memorija je dozvoljena u podešavanjima.",
                    "enabled"
                );

            } else {

                clearMemoryProposal();

                setMemoryPrivacyStatus(
                    "Dugoročna memorija je isključena. " +
                    "Sačuvane informacije možeš pregledati i obrisati.",
                    "disabled"
                );
            }

            if (memoryResult.error) {
                throw memoryResult.error;
            }

            memoryItems =
                memoryResult.data ?? [];

            renderMemory();

            if (memoryItems.length === 0) {

                setMemoryStatus(
                    "Još nema zapamćenih informacija."
                );

            } else if (
                memoryItems.length >= MAX_MEMORY_ITEMS
            ) {

                setMemoryStatus(
                    "Prikazano je do 100 najnovijih informacija."
                );

            } else {

                setMemoryStatus("");
            }

            return true;

        } catch (error) {

            if (!isCurrentUser(userId)) {
                return false;
            }

            memoryItems = [];

            renderMemory();

            setMemoryStatus(
                "Nije moguće učitati AI memoriju.",
                true
            );

            if (

                !elements.memoryPrivacyStatus.classList.contains(
                    "is-enabled"
                ) &&

                !elements.memoryPrivacyStatus.classList.contains(
                    "is-disabled"
                )
            ) {

                clearMemoryProposal();

                setMemoryPrivacyStatus(
                    "Podešavanja memorije nisu proverena.",
                    "error"
                );
            }

            console.warn(
                "Memory loading failed:",
                error?.code ?? "request_error"
            );

            return false;
        }
    }

    // REFRESH LONG-TERM MEMORY

    async function refreshMemory() {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy
        ) {
            return;
        }

        isHistoryBusy = true;

        setControls();

        try {

            await loadMemory();

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // DELETE INDIVIDUAL MEMORY

    async function deleteMemory(memoryId) {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy ||
            !isValidUuid(memoryId)
        ) {
            return;
        }

        const confirmed = window.confirm(
            "Da li želiš da obrišeš ovu zapamćenu informaciju? " +
            "Istorija razgovora neće biti obrisana."
        );

        if (!confirmed) return;

        const userId = currentUser.id;

        clearMemoryProposal();

        isHistoryBusy = true;

        setControls();

        setMemoryStatus(
            "Brisanje informacije…"
        );

        try {

            const { data, error } = await db
                .from("ai_memory")
                .delete()
                .eq("user_id", userId)
                .eq("id", memoryId)
                .select("id")
                .maybeSingle();

            if (!isCurrentUser(userId)) {
                return;
            }

            if (error) throw error;

            if (data?.id !== memoryId) {

                throw new Error(
                    "Deletion not confirmed"
                );
            }

            memoryItems = memoryItems.filter(
                (entry) =>
                    entry.id !== memoryId
            );

            renderMemory();

            if (
                await loadMemory() &&
                isCurrentUser(userId) &&
                memoryItems.length > 0
            ) {

                setMemoryStatus(
                    "Informacija je obrisana."
                );
            }

        } catch (error) {

            if (!isCurrentUser(userId)) {
                return;
            }

            setMemoryStatus(
                "Brisanje informacije nije potvrđeno.",
                true
            );

            console.warn(
                "Memory deletion failed:",
                error?.code ?? "request_error"
            );

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // CLEAR ALL LONG-TERM MEMORY

    async function clearAllMemory() {

        if (
            !currentUser ||
            isSending ||
            isHistoryBusy ||
            memoryItems.length === 0
        ) {
            return;
        }

        const confirmed = window.confirm(
            "Da li želiš da obrišeš sve zapamćene informacije? " +
            "Ova radnja ne briše razgovore i ne može se poništiti."
        );

        if (!confirmed) return;

        const userId = currentUser.id;

        clearMemoryProposal();

        isHistoryBusy = true;

        setControls();

        setMemoryStatus(
            "Brisanje memorije…"
        );

        try {

            const { error } = await db
                .from("ai_memory")
                .delete()
                .eq("user_id", userId);

            if (!isCurrentUser(userId)) {
                return;
            }

            if (error) throw error;

            const loaded =
                await loadMemory();

            if (!isCurrentUser(userId)) {
                return;
            }

            if (!loaded || memoryItems.length !== 0) {

                setMemoryStatus(
                    "Nije potvrđeno da je memorija prazna. " +
                    "Osveži listu i proveri.",
                    true
                );

                return;
            }

            setMemoryStatus(
                "Sve zapamćene informacije su obrisane."
            );

        } catch (error) {

            if (!isCurrentUser(userId)) {
                return;
            }

            setMemoryStatus(
                "Brisanje memorije nije potvrđeno.",
                true
            );

            console.warn(
                "Clear memory failed:",
                error?.code ?? "request_error"
            );

        } finally {

            isHistoryBusy = false;
            setControls();
        }
    }

    // START APPLICATION

    if (document.readyState === "loading") {

        document.addEventListener(
            "DOMContentLoaded",
            initialize,
            { once: true }
        );

    } else {

        initialize();
    }

})();
