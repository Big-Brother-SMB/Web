export async function init(common) {
    if (common.admin_permission["foyer_perm"] !== 2) {
        common.loadpage("/options");
        return;
    }

    const btnRetour = document.getElementById("btn_retour");
    if (btnRetour) btnRetour.classList.add("cache");

    // --- Constantes & références DOM ---
    const EQUIPEMENTS_FIXES = ["Arcade", "Baby Foot 1", "Baby Foot 2", "Billard", "Piano", "Guitare", "Batterie"];
    const DUREE_EQUIPEMENT_MS = 50 * 60 * 1000; // 50 minutes pour les équipements fixes
    const DUREE_OBJET_MS = 2 * 60 * 60 * 1000;  // 2 heures pour les jeux et manuels
    const SEUIL_ALERTE_TIMER_MS = 5 * 60 * 1000;
    const SCAN_DEBOUNCE_MS = 400;
    const LASER_RESET_DELAY_MS = 200;

    const inputCodeBar = document.getElementById("code_bar");
    const inputCodeObjet = document.getElementById("code_objet");
    const inputName = document.getElementById("name");

    // --- État applicatif ---
    const objetsDict = new Map();       // code -> nom
    const usersByUuid = new Map();      // uuid -> { uuid, name, codeBarre }
    const usersByBarcode = new Map();   // codeBarre -> { uuid, name, codeBarre }
    const pretsEnClotureAuto = new Set(); // Évite les clôtures concurrentes à expiration

    let listPret = [];
    let selectedUserUuid = null;
    let lastScanLock = { code: "", time: 0 };
    let refreshModalOuverte = null;

    // =========================================================================
    // 1. Calcul et formatage des comptes à rebours
    // =========================================================================
    function getDureePretMs(nomObjet) {
        return EQUIPEMENTS_FIXES.includes(nomObjet) ? DUREE_EQUIPEMENT_MS : DUREE_OBJET_MS;
    }

    function getTempsRestantMs(pret) {
        const debutMs = new Date(pret.debut).getTime();
        if (Number.isNaN(debutMs)) return getDureePretMs(pret.objet);
        return (debutMs + getDureePretMs(pret.objet)) - Date.now();
    }

    function formatTempsRestant(ms) {
        const totalSec = Math.max(0, Math.ceil(ms / 1000));
        const heures = Math.floor(totalSec / 3600);
        const minutes = Math.floor((totalSec % 3600) / 60);
        const secondes = totalSec % 60;

        if (heures > 0) {
            return `${heures}h ${String(minutes).padStart(2, "0")}m ${String(secondes).padStart(2, "0")}s`;
        }
        return `${String(minutes).padStart(2, "0")}:${String(secondes).padStart(2, "0")}`;
    }

    function renderTimerBadgeHtml(nomObjet, restantMs) {
        const warningClass = restantMs <= SEUIL_ALERTE_TIMER_MS ? "timer-warning" : "";
        return `
            <span class="timer-badge ${warningClass}" data-timer-objet="${nomObjet}">
                ${formatTempsRestant(restantMs)}
            </span>
        `;
    }

    // =========================================================================
    // 2. Chargement initial du catalogue et des utilisateurs
    // =========================================================================
    async function chargerObjetsBDD() {
        const liste = await common.socketAdminAsync("getObjetsCatalog", null) || [];
        objetsDict.clear();
        liste.forEach(item => objetsDict.set(item.code, item.nom));
    }

    async function chargerUtilisateurs() {
        const listUsers = common.nameOrder(await common.socketAdminAsync("getListUser", null) || []);
        const nomsPourAutocomplete = [];
        const mapNomVersUuid = new Map();

        usersByUuid.clear();
        usersByBarcode.clear();

        listUsers.forEach(u => {
            const fullName = common.name(u.first_name, u.last_name);
            const userObj = { uuid: u.uuid, name: fullName, codeBarre: String(u.code_barre || "") };

            usersByUuid.set(u.uuid, userObj);
            if (userObj.codeBarre) {
                usersByBarcode.set(userObj.codeBarre, userObj);
            }
            nomsPourAutocomplete.push(fullName);
            mapNomVersUuid.set(fullName, u.uuid);
        });

        common.autocomplete(inputName, nomsPourAutocomplete, (nomChoisi) => {
            const uuid = mapNomVersUuid.get(nomChoisi);
            if (uuid) selectionnerUtilisateur(uuid);
        }, true);
    }

    await Promise.all([chargerObjetsBDD(), chargerUtilisateurs()]);

    // =========================================================================
    // 3. Sélection de l'emprunteur & réinitialisation des champs
    // =========================================================================
    function selectionnerUtilisateur(uuid) {
        const user = usersByUuid.get(uuid);
        if (!user) return;

        selectedUserUuid = user.uuid;
        inputName.value = user.name;
        inputCodeBar.value = user.codeBarre;
        inputCodeObjet.focus();
    }

    function reinitialiserChamps() {
        selectedUserUuid = null;
        inputName.value = "";
        inputCodeBar.value = "";
        inputCodeObjet.value = "";
        inputCodeBar.focus();
    }

    function searchUserByBarcode(code) {
        const cleanCode = String(code).trim();
        inputCodeBar.value = cleanCode;
        const user = usersByBarcode.get(cleanCode);
        if (user) {
            selectionnerUtilisateur(user.uuid);
        }
    }

    // =========================================================================
    // 4. Gestion métier des prêts (création, clôture, timers, scan)
    // =========================================================================
    async function mettreAJourTimers() {
        const expirationsPromises = [];

        for (const pret of listPret) {
            const restant = getTempsRestantMs(pret);

            if (restant <= 0) {
                if (!pretsEnClotureAuto.has(pret.objet)) {
                    pretsEnClotureAuto.add(pret.objet);
                    const promise = finPret(pret.objet, true, true).finally(() => {
                        pretsEnClotureAuto.delete(pret.objet);
                    });
                    expirationsPromises.push(promise);
                }
                continue;
            }

            document.querySelectorAll("[data-timer-objet]").forEach(badge => {
                if (badge.dataset.timerObjet === pret.objet) {
                    badge.textContent = formatTempsRestant(restant);
                    badge.classList.toggle("timer-warning", restant <= SEUIL_ALERTE_TIMER_MS);
                }
            });
        }

        if (expirationsPromises.length > 0) {
            await Promise.all(expirationsPromises);
            await actualiserPret();
            if (isPopupOuverte() && typeof refreshModalOuverte === "function") {
                await refreshModalOuverte();
            }
        }
    }

    async function actualiserPret() {
        listPret = await common.socketAdminAsync("getPretsActuel", null) || [];

        // Réinitialisation visuelle des équipements fixes
        for (const elem of EQUIPEMENTS_FIXES) {
            const img = document.getElementById(elem);
            const label = document.getElementById(`${elem}-Name`);
            if (img) img.classList.remove("grayscale");
            if (label) label.textContent = "Libre";
        }

        // Application de l'état des prêts actifs
        listPret.forEach(pret => {
            const img = document.getElementById(pret.objet);
            const label = document.getElementById(`${pret.objet}-Name`);
            const user = usersByUuid.get(pret.uuid);

            if (label && user && EQUIPEMENTS_FIXES.includes(pret.objet)) {
                const restant = getTempsRestantMs(pret);
                label.innerHTML = `<span>${user.name}</span>${renderTimerBadgeHtml(pret.objet, restant)}`;
            }
            if (img) {
                img.classList.add("grayscale");
            }
        });

        await mettreAJourTimers();
    }

    async function debutPret(nomObjet, skipRefresh = false) {
        if (!selectedUserUuid) {
            alert("Veuillez d'abord sélectionner ou scanner un emprunteur.");
            return false;
        }

        await common.socketAdminAsync("addPret", {
            obj: nomObjet,
            debut: new Date(),
            uuid: selectedUserUuid
        });

        reinitialiserChamps();
        if (!skipRefresh) await actualiserPret();
        return true;
    }

    async function finPret(nomObjet, skipRefresh = false, isAuto = false) {
        const pretEnCours = listPret.find(p => p.objet === nomObjet);
        if (!pretEnCours) return false;

        await common.socketAdminAsync("finPret", {
            obj: nomObjet,
            debut: pretEnCours.debut,
            uuid: pretEnCours.uuid,
            fin: new Date()
        });

        if (isAuto) {
            const com = pretEnCours.commentaire
                ? `${pretEnCours.commentaire} - Rendu Automatiquement`
                : "Rendu Automatiquement";

            await common.socketAdminAsync("commentairePret", {
                obj: nomObjet,
                uuid: pretEnCours.uuid,
                debut: pretEnCours.debut,
                com
            });
        } else {
            reinitialiserChamps();
        }

        if (!skipRefresh) await actualiserPret();
        return true;
    }

    async function traiterScanObjet(codeObjet) {
        const now = Date.now();
        if (lastScanLock.code === codeObjet && now - lastScanLock.time < SCAN_DEBOUNCE_MS) {
            return;
        }
        lastScanLock = { code: codeObjet, time: now };

        const nomObjet = objetsDict.get(codeObjet) || codeObjet;
        await actualiserPret();

        const pretActif = listPret.find(p => p.objet === nomObjet || p.objet === codeObjet);
        if (pretActif) {
            await finPret(pretActif.objet);
        } else if (selectedUserUuid) {
            await debutPret(nomObjet);
        } else {
            alert("Veuillez d'abord sélectionner ou scanner un emprunteur.");
            inputCodeObjet.value = "";
        }
    }

    // =========================================================================
    // 5. Verrouillage modal (scroll, focus trap, nettoyage à la fermeture)
    // =========================================================================
    if (typeof common.popUp_Stop === "function" && !common._popupStopWrapped) {
        const originalPopUpStop = common.popUp_Stop.bind(common);
        common.popUp_Stop = (...args) => {
            if (typeof common._activePopupCleanup === "function") {
                const fn = common._activePopupCleanup;
                common._activePopupCleanup = null;
                fn();
            }
            return originalPopUpStop(...args);
        };
        common._popupStopWrapped = true;
    }

    function isElementHidden(el) {
        if (!el || !el.isConnected) return true;
        if (el.hidden || el.getAttribute("aria-hidden") === "true") return true;
        if (el.classList.contains("cache") || el.classList.contains("hidden")) return true;
        if (el.style.display === "none" || el.style.visibility === "hidden" || el.style.opacity === "0") return true;

        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return true;

        const rect = el.getBoundingClientRect();
        return rect.width === 0 || rect.height === 0;
    }

    function isPopupOuverte() {
        const popupBody = document.getElementById("popup-body");
        if (!popupBody) return false;

        let current = popupBody;
        while (current && current !== document.body) {
            if (isElementHidden(current)) return false;
            current = current.parentElement;
        }
        return true;
    }

    function detecterOverlayDedie(popupBox) {
        const parentOfBox = popupBox ? popupBox.parentElement : null;
        const isOverlay = Boolean(
            parentOfBox &&
            parentOfBox !== document.body &&
            parentOfBox !== document.documentElement &&
            !parentOfBox.querySelector("#table-emprunts") &&
            /popup|modal|overlay/i.test(`${parentOfBox.id} ${parentOfBox.className}`)
        );
        return isOverlay ? parentOfBox : null;
    }

    function verrouillerPopup(popupBody) {
        if (!popupBody) return;

        if (typeof common._activePopupCleanup === "function") {
            common._activePopupCleanup();
            common._activePopupCleanup = null;
        }
        document.getElementById("modal-external-blocker")?.remove();

        const popupBox = popupBody.parentElement;
        const overlay = detecterOverlayDedie(popupBox);

        // Sauvegarde ciblée des styles avant modification pour restauration fidèle
        const prevBoxStyles = popupBox ? {
            maxHeight: popupBox.style.maxHeight,
            height: popupBox.style.height,
            display: popupBox.style.display,
            flexDirection: popupBox.style.flexDirection,
            overflow: popupBox.style.overflow,
            boxSizing: popupBox.style.boxSizing,
            pointerEvents: popupBox.style.pointerEvents,
            zIndex: popupBox.style.zIndex
        } : null;

        const prevBodyStyles = {
            flex: popupBody.style.flex,
            minHeight: popupBody.style.minHeight,
            maxHeight: popupBody.style.maxHeight,
            display: popupBody.style.display,
            flexDirection: popupBody.style.flexDirection,
            overflow: popupBody.style.overflow,
            overscrollBehavior: popupBody.style.overscrollBehavior,
            boxSizing: popupBody.style.boxSizing
        };

        const prevOverlayStyles = overlay ? {
            position: overlay.style.position,
            inset: overlay.style.inset,
            width: overlay.style.width,
            height: overlay.style.height,
            pointerEvents: overlay.style.pointerEvents,
            overscrollBehavior: overlay.style.overscrollBehavior,
            zIndex: overlay.style.zIndex
        } : null;

        const childrenPrevShrink = popupBox
            ? Array.from(popupBox.children).map(ch => ({ el: ch, shrink: ch.style.flexShrink }))
            : [];

        // Mise en page flex de la boîte modale
        if (popupBox && popupBox !== document.body) {
            popupBox.style.maxHeight = "85vh";
            popupBox.style.height = "auto";
            popupBox.style.display = "flex";
            popupBox.style.flexDirection = "column";
            popupBox.style.overflow = "hidden";
            popupBox.style.boxSizing = "border-box";
            popupBox.style.pointerEvents = "auto";

            Array.from(popupBox.children).forEach(child => {
                if (child !== popupBody) child.style.flexShrink = "0";
            });
        }

        const hasInnerScrollZone = Boolean(popupBody.querySelector(".modal-scroll-zone"));
        popupBody.style.flex = "1 1 auto";
        popupBody.style.minHeight = "0";
        popupBody.style.maxHeight = "calc(85vh - 65px)";
        popupBody.style.display = "flex";
        popupBody.style.flexDirection = "column";
        popupBody.style.overflow = hasInnerScrollZone ? "hidden" : "auto";
        popupBody.style.overscrollBehavior = "contain";
        popupBody.style.boxSizing = "border-box";

        // Configuration ou création de l'arrière-plan bloquant
        let createdBackdrop = null;
        if (overlay) {
            overlay.style.position = "fixed";
            overlay.style.inset = "0";
            overlay.style.width = "100vw";
            overlay.style.height = "100vh";
            overlay.style.pointerEvents = "auto";
            overlay.style.overscrollBehavior = "contain";
            overlay.style.zIndex = "9998";
        } else if (popupBox) {
            createdBackdrop = document.createElement("div");
            createdBackdrop.id = "modal-external-blocker";
            createdBackdrop.style.cssText = `
                position: fixed;
                inset: 0;
                width: 100vw;
                height: 100vh;
                background: rgba(0, 0, 0, 0.45);
                z-index: 9998;
                pointer-events: auto;
                overscroll-behavior: contain;
            `;
            document.body.appendChild(createdBackdrop);
            popupBox.style.zIndex = "9999";
        }

        // Blocage du scroll de l'arrière-plan
        const prevDocStyles = {
            htmlOverflow: document.documentElement.style.overflow,
            bodyOverflow: document.body.style.overflow,
            htmlOverscroll: document.documentElement.style.overscrollBehavior,
            bodyOverscroll: document.body.style.overscrollBehavior
        };
        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
        document.documentElement.style.overscrollBehavior = "none";
        document.body.style.overscrollBehavior = "none";

        const getScrollContainer = () => popupBody.querySelector(".modal-scroll-zone") || popupBody;
        const focusableSelector =
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

        let isClosingPopup = false;

        const libererPopup = () => {
            if (typeof common._activePopupCleanup === "function") {
                const fn = common._activePopupCleanup;
                common._activePopupCleanup = null;
                fn();
            }
        };

        const onExternalWheelOrTouch = (evt) => {
            if (!getScrollContainer().contains(evt.target)) {
                evt.preventDefault();
            }
        };

        const onExternalPointer = (evt) => {
            if (popupBox && !popupBox.contains(evt.target)) {
                evt.preventDefault();
                evt.stopPropagation();
            }
        };

        const onModalKeydown = (evt) => {
            if (isClosingPopup || !isPopupOuverte()) {
                libererPopup();
                return;
            }

            if (evt.key === "Tab" && popupBox) {
                const focusables = Array.from(popupBox.querySelectorAll(focusableSelector))
                    .filter(el => el.offsetParent !== null);

                if (focusables.length === 0) {
                    evt.preventDefault();
                    return;
                }

                const first = focusables[0];
                const last = focusables[focusables.length - 1];

                if (evt.shiftKey) {
                    if (document.activeElement === first || !popupBox.contains(document.activeElement)) {
                        last.focus();
                        evt.preventDefault();
                    }
                } else if (document.activeElement === last || !popupBox.contains(document.activeElement)) {
                    first.focus();
                    evt.preventDefault();
                }
                return;
            }

            const scrollKeys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
            if (scrollKeys.includes(evt.key) && !getScrollContainer().contains(evt.target)) {
                evt.preventDefault();
            }
        };

        const onFocusIn = (evt) => {
            if (isClosingPopup || !isPopupOuverte()) {
                libererPopup();
                return;
            }
            const target = evt.target;
            // Ne jamais recapturer le focus quand le navigateur le relâche vers document.body
            if (!target || target === document.body || target === document.documentElement) {
                return;
            }
            if (popupBox && !popupBox.contains(target)) {
                popupBox.querySelector(focusableSelector)?.focus();
            }
        };

        // Anticipe le clic sur l'en-tête / croix de fermeture avant déplacement du focus
        const onPopupMouseDown = (evt) => {
            if (popupBox && popupBox.contains(evt.target) && !popupBody.contains(evt.target)) {
                isClosingPopup = true;
                requestAnimationFrame(() => {
                    if (!isPopupOuverte()) libererPopup();
                    else isClosingPopup = false;
                });
            }
        };

        const onPopupClick = () => {
            requestAnimationFrame(() => {
                if (!isPopupOuverte()) libererPopup();
            });
        };

        document.addEventListener("wheel", onExternalWheelOrTouch, { passive: false });
        document.addEventListener("touchmove", onExternalWheelOrTouch, { passive: false });
        document.addEventListener("mousedown", onExternalPointer, true);
        document.addEventListener("click", onExternalPointer, true);
        document.addEventListener("keydown", onModalKeydown, true);
        document.addEventListener("focusin", onFocusIn, true);
        if (popupBox) {
            popupBox.addEventListener("mousedown", onPopupMouseDown, true);
            popupBox.addEventListener("click", onPopupClick);
        }

        const observer = new MutationObserver(() => {
            if (!isPopupOuverte()) libererPopup();
        });

        let watched = popupBody;
        while (watched && watched !== document.documentElement) {
            observer.observe(watched, {
                attributes: true,
                attributeFilter: ["style", "class", "hidden", "aria-hidden"]
            });
            watched = watched.parentElement;
        }
        observer.observe(document.body, { childList: true });

        common._activePopupCleanup = () => {
            isClosingPopup = true;
            refreshModalOuverte = null;
            observer.disconnect();

            document.removeEventListener("wheel", onExternalWheelOrTouch);
            document.removeEventListener("touchmove", onExternalWheelOrTouch);
            document.removeEventListener("mousedown", onExternalPointer, true);
            document.removeEventListener("click", onExternalPointer, true);
            document.removeEventListener("keydown", onModalKeydown, true);
            document.removeEventListener("focusin", onFocusIn, true);
            if (popupBox) {
                popupBox.removeEventListener("mousedown", onPopupMouseDown, true);
                popupBox.removeEventListener("click", onPopupClick);
            }

            if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
                document.activeElement.blur();
            }

            // Restaure les styles sans annuler un display:none déjà appliqué à la fermeture
            if (popupBox && prevBoxStyles) {
                const wasHidden = popupBox.style.display === "none" || popupBox.classList.contains("cache");
                Object.assign(popupBox.style, prevBoxStyles);
                if (wasHidden) popupBox.style.display = "none";
            }
            Object.assign(popupBody.style, prevBodyStyles);
            if (overlay && prevOverlayStyles) {
                const wasHidden = overlay.style.display === "none" || overlay.classList.contains("cache");
                Object.assign(overlay.style, prevOverlayStyles);
                if (wasHidden) overlay.style.display = "none";
            }
            childrenPrevShrink.forEach(({ el, shrink }) => {
                if (el) el.style.flexShrink = shrink;
            });

            document.documentElement.style.overflow = prevDocStyles.htmlOverflow;
            document.body.style.overflow = prevDocStyles.bodyOverflow;
            document.documentElement.style.overscrollBehavior = prevDocStyles.htmlOverscroll;
            document.body.style.overscrollBehavior = prevDocStyles.bodyOverscroll;

            createdBackdrop?.remove();
            document.getElementById("modal-external-blocker")?.remove();
        };
    }

    // =========================================================================
    // 6. Pop-up unifiée par catégorie (mode "details" ou "action")
    // =========================================================================
    function getObjetsTriesParPrefixe(prefixe) {
        return Array.from(objetsDict.entries())
            .filter(([code]) => code.startsWith(prefixe))
            .map(([code, nom]) => ({ code, nom }))
            .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
    }

    function ouvrirModalCategorie(prefixe, titreCategorie, mode) {
        const isAction = mode === "action";
        const titreModal = isAction ? `Emprunt manuel - ${titreCategorie}` : `Détails - ${titreCategorie}`;

        common.popUp_Active(titreModal, "attente", async (bnt) => {
            bnt.style.display = "none";

            const popupBody = document.getElementById("popup-body");
            popupBody.innerHTML = "";

            const stickyTop = document.createElement("div");
            stickyTop.className = "modal-sticky-top";

            const infoBar = document.createElement("div");
            const updateInfoBar = () => {
                if (!isAction) return;
                const user = usersByUuid.get(selectedUserUuid);
                if (user) {
                    infoBar.className = "modal-info-bar";
                    infoBar.textContent = `Emprunt au nom de : ${user.name}`;
                } else {
                    infoBar.className = "modal-info-bar warning";
                    infoBar.textContent = "Aucun emprunteur sélectionné (retours uniquement)";
                }
            };
            if (isAction) {
                updateInfoBar();
                stickyTop.appendChild(infoBar);
            }

            const searchInput = document.createElement("input");
            searchInput.type = "text";
            searchInput.className = "modal-search";
            searchInput.placeholder = "Filtrer par nom ou code...";
            searchInput.style.width = "fit-content";
            stickyTop.appendChild(searchInput);

            popupBody.appendChild(stickyTop);

            const scrollZone = document.createElement("div");
            scrollZone.className = "modal-scroll-zone";

            const table = document.createElement("table");
            table.className = "modal-table";
            table.innerHTML = isAction
                ? `<thead>
                    <tr>
                        <th class="col-code-action">Code</th>
                        <th class="col-nom-action">Nom de l'objet</th>
                        <th class="col-statut-action">Statut</th>
                        <th class="col-btn-action">Action</th>
                    </tr>
                   </thead>
                   <tbody></tbody>`
                : `<thead>
                    <tr>
                        <th class="col-code-details">Code</th>
                        <th class="col-nom-details">Nom de l'objet</th>
                        <th class="col-statut-details">Statut</th>
                    </tr>
                   </thead>
                   <tbody></tbody>`;

            const tbody = table.querySelector("tbody");
            scrollZone.appendChild(table);
            popupBody.appendChild(scrollZone);

            verrouillerPopup(popupBody);

            const objetsCategorie = getObjetsTriesParPrefixe(prefixe);

            const renderRows = async (refreshServer = false) => {
                if (refreshServer) await actualiserPret();
                updateInfoBar();

                const filtre = searchInput.value.trim().toLowerCase();
                tbody.innerHTML = "";

                const resultats = objetsCategorie.filter(
                    ({ code, nom }) => !filtre || nom.toLowerCase().includes(filtre) || code.includes(filtre)
                );

                if (resultats.length === 0) {
                    const colSpan = isAction ? 4 : 3;
                    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-row">Aucun objet trouvé</td></tr>`;
                    return;
                }

                resultats.forEach(({ code, nom }) => {
                    const tr = document.createElement("tr");
                    const pretActif = listPret.find(p => p.objet === nom || p.objet === code);
                    const user = pretActif ? usersByUuid.get(pretActif.uuid) : null;
                    const restant = pretActif ? getTempsRestantMs(pretActif) : 0;

                    const statutHtml = pretActif
                        ? `<span class="badge-status badge-busy">${user ? user.name : "Emprunté"}</span>${renderTimerBadgeHtml(pretActif.objet, restant)}`
                        : `<span class="badge-status badge-free">Libre</span>`;

                    if (!isAction) {
                        tr.innerHTML = `
                            <td class="col-code-details"><span class="code-badge">${code}</span></td>
                            <td class="col-nom-details td-left"><strong>${nom}</strong></td>
                            <td class="col-statut-details">${statutHtml}</td>
                        `;
                    } else {
                        tr.innerHTML = `
                            <td class="col-code-action"><span class="code-badge">${code}</span></td>
                            <td class="col-nom-action td-left"><strong>${nom}</strong></td>
                            <td class="col-statut-action">${statutHtml}</td>
                            <td class="col-btn-action"></td>
                        `;

                        const actionBtn = document.createElement("button");
                        actionBtn.className = "btn btn-modal-action";

                        if (pretActif) {
                            actionBtn.textContent = "Rendre";
                            actionBtn.classList.add("btn-return");
                            actionBtn.addEventListener("click", async () => {
                                await finPret(pretActif.objet, true);
                                await renderRows(true);
                            });
                        } else {
                            actionBtn.textContent = "Emprunter";
                            actionBtn.classList.add("btn-borrow");
                            actionBtn.addEventListener("click", async () => {
                                const ok = await debutPret(nom, true);
                                if (ok) await renderRows(true);
                            });
                        }
                        tr.children[3].appendChild(actionBtn);
                    }

                    tbody.appendChild(tr);
                });
            };

            searchInput.addEventListener("input", () => renderRows(false));
            refreshModalOuverte = () => renderRows(false);
            await renderRows(true);
            searchInput.focus();
        });
    }

    // =========================================================================
    // 7. Écouteurs clavier (scanner laser), champs, grille & navigation
    // =========================================================================
    let resetTimer = null;
    let barcodeLaser = "";

    const keydownHandler = (evt) => {
        if (window.location.pathname !== "/admin/pret") {
            document.removeEventListener("keydown", keydownHandler);
            return;
        }
        if (isPopupOuverte()) return;

        const active = document.activeElement;
        if (active && (active.id === "name" || active.classList.contains("modal-search"))) {
            return;
        }

        if (resetTimer) clearTimeout(resetTimer);

        if (evt.key === "Enter") {
            if (/^\d{5}$/.test(barcodeLaser)) {
                evt.preventDefault();
                if (usersByBarcode.has(barcodeLaser)) {
                    searchUserByBarcode(barcodeLaser);
                } else {
                    inputCodeObjet.value = barcodeLaser;
                    traiterScanObjet(barcodeLaser);
                }
            }
            barcodeLaser = "";
            return;
        }

        if (evt.key.length === 1) {
            barcodeLaser += evt.key;
        }
        resetTimer = setTimeout(() => { barcodeLaser = ""; }, LASER_RESET_DELAY_MS);
    };

    document.addEventListener("keydown", keydownHandler);
    setTimeout(() => inputCodeBar.focus(), 300);

    const timerInterval = setInterval(async () => {
        if (window.location.pathname !== "/admin/pret") {
            clearInterval(timerInterval);
            return;
        }
        await mettreAJourTimers();
    }, 1000);

    inputCodeBar.addEventListener("input", () => {
        if (inputCodeBar.value.length === 5) {
            searchUserByBarcode(inputCodeBar.value);
        }
    });

    inputCodeObjet.addEventListener("input", () => {
        if (inputCodeObjet.value.length === 5) {
            traiterScanObjet(inputCodeObjet.value);
        }
    });

    // Déclencheurs des modales de catégories (Jeux de Société & Manuels)
    const declencheursCategories = [
        { id: "Jeux de société-Name", prefixe: "00", titre: "Jeux de Société", mode: "details" },
        { id: "td-header-jeux",       prefixe: "00", titre: "Jeux de Société", mode: "details" },
        { id: "Manuels-Name",         prefixe: "01", titre: "Manuels",         mode: "details" },
        { id: "td-header-manuels",    prefixe: "01", titre: "Manuels",         mode: "details" },
        { id: "Jeux de société",      prefixe: "00", titre: "Jeux de Société", mode: "action" },
        { id: "Manuels",              prefixe: "01", titre: "Manuels",         mode: "action" }
    ];

    declencheursCategories.forEach(({ id, prefixe, titre, mode }) => {
        document.getElementById(id)?.addEventListener("click", () => {
            ouvrirModalCategorie(prefixe, titre, mode);
        });
    });

    // Clic direct sur les icônes des équipements fixes
    for (const elem of EQUIPEMENTS_FIXES) {
        const el = document.getElementById(elem);
        if (el) {
            el.addEventListener("click", async () => {
                await actualiserPret();
                if (el.classList.contains("grayscale")) {
                    await finPret(elem);
                } else {
                    await debutPret(elem);
                }
            });
        }
    }

    const allerVersPage = async (url) => {
        if (typeof common._activePopupCleanup === "function") {
            common._activePopupCleanup();
            common._activePopupCleanup = null;
        }
        await common.loadpage(url);
        window.scrollTo({ top: 0, behavior: "smooth" });
    };

    document.getElementById("historique")?.addEventListener("click", () => allerVersPage("/admin/pret/historique"));
    document.getElementById("btn_gestion_objets")?.addEventListener("click", () => allerVersPage("/admin/pret/catalogue"));

    await actualiserPret();
}