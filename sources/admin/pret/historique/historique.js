export async function init(common) {
    if (common.admin_permission["foyer_perm"] !== 2) {
        common.loadpage("/options");
        return;
    }

    const btnRetour = document.getElementById("btn_retour");
    if (btnRetour) {
        btnRetour.classList.remove("cache");
        btnRetour.setAttribute("url", "/admin/pret");
    }

    // --- Références DOM ET état ---
    const tbody = document.getElementById("tbody");
    const searchInput = document.getElementById("search_historique");
    const filterStatut = document.getElementById("filter_statut");

    const usersMap = new Map();
    const catalogueMap = new Map();
    let allPrets = [];

    // =========================================================================
    // 1. Chargement des référentiels (utilisateurs et catalogue)
    // =========================================================================
    const [listUsers, listCatalog] = await Promise.all([
        common.socketAdminAsync("getListUser", null),
        common.socketAdminAsync("getObjetsCatalog", null)
    ]);

    (listUsers || []).forEach(u => {
        usersMap.set(u.uuid, common.name(u.first_name, u.last_name));
    });

    (listCatalog || []).forEach(item => {
        catalogueMap.set(item.code, item.nom);
    });

    // =========================================================================
    // 2. Édition du commentaire d'un prêt
    // =========================================================================
    function ouvrirModalCommentaire(pret) {
        common.popUp_Active("Commentaire", "attente", (bnt) => {
            bnt.style.display = "";
            bnt.textContent = "Confirmer";

            const popupBody = document.getElementById("popup-body");
            popupBody.innerHTML = "";

            const textarea = document.createElement("textarea");
            textarea.className = "modal-textarea";
            textarea.value = pret.commentaire || "";
            textarea.placeholder = "Écrivez un commentaire ici...";
            popupBody.appendChild(textarea);
            textarea.focus();

            bnt.addEventListener("click", async () => {
                const com = textarea.value.trim() === "" ? null : textarea.value.trim();
                await common.socketAdminAsync("commentairePret", {
                    obj: pret.objet,
                    uuid: pret.uuid,
                    debut: pret.debut,
                    com
                });
                common.popUp_Stop();
                await chargerHistorique();
            }, { once: true });
        });
    }

    // =========================================================================
    // 3. Filtrage et rendu du tableau
    // =========================================================================
    function renderTable() {
        const query = searchInput.value.trim().toLowerCase();
        const statut = filterStatut.value;
        tbody.innerHTML = "";

        const filtered = allPrets.filter(pret => {
            if (statut === "ongoing" && pret.fin !== null) return false;
            if (statut === "done" && pret.fin === null) return false;

            const userName = (usersMap.get(pret.uuid) || "Inconnu").toLowerCase();
            const objName = (catalogueMap.get(pret.objet) || pret.objet || "").toLowerCase();
            const comment = (pret.commentaire || "").toLowerCase();

            return !query || userName.includes(query) || objName.includes(query) || comment.includes(query);
        });

        filtered.forEach(pret => {
            const tr = document.createElement("tr");
            const userName = usersMap.get(pret.uuid) || "Inconnu";
            const nomAffiche = catalogueMap.get(pret.objet) || pret.objet;
            const debutStr = common.getDateHour(new Date(pret.debut));
            const finHtml = pret.fin === null
                ? `<span class="badge-ongoing">En cours</span>`
                : common.getDateHour(new Date(pret.fin));

            tr.innerHTML = `
                <td>${userName}</td>
                <td><strong>${nomAffiche}</strong></td>
                <td>${debutStr}</td>
                <td>${finHtml}</td>
                <td></td>
            `;

            const hasComment = pret.commentaire !== null && pret.commentaire.trim() !== "";
            const comEl = document.createElement("div");
            comEl.className = `comment-cell-content ${hasComment ? "has-comment" : "no-comment"}`;
            comEl.textContent = hasComment ? pret.commentaire : "RAS";
            comEl.title = "Cliquer pour modifier le commentaire";
            comEl.addEventListener("click", () => ouvrirModalCommentaire(pret));

            tr.children[4].appendChild(comEl);
            tbody.appendChild(tr);
        });
    }

    async function chargerHistorique() {
        const listPret = await common.socketAdminAsync("getAllPrets", null) || [];
        allPrets = [...listPret].reverse();
        renderTable();
    }

    // =========================================================================
    // 4. Événements et initialisation
    // =========================================================================
    searchInput.addEventListener("input", renderTable);
    filterStatut.addEventListener("change", renderTable);

    await chargerHistorique();
}