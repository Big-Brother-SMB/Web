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
    const tbody = document.getElementById("tbody_catalogue");
    const selectCat = document.getElementById("select_cat");
    const inputNom = document.getElementById("add_nom");
    const btnAjouter = document.getElementById("btn_ajouter");
    const searchInput = document.getElementById("search_catalogue");

    let listeCatalog = [];

    // =========================================================================
    // 1. Modales d'action (Renommer / Supprimer)
    // =========================================================================
    function ouvrirModalRenommer(item) {
        common.popUp_Active(`Renommer (${item.code})`, "attente", (bnt) => {
            bnt.style.display = "";
            bnt.textContent = "Enregistrer";

            const popupBody = document.getElementById("popup-body");
            popupBody.innerHTML = "";

            const input = document.createElement("input");
            input.type = "text";
            input.className = "modal-input";
            input.value = item.nom;
            popupBody.appendChild(input);
            input.focus();
            input.select();

            bnt.addEventListener("click", async () => {
                const nouveauNom = input.value.trim();
                if (!nouveauNom) return;

                await common.socketAdminAsync("saveObjetCatalog", { code: item.code, nom: nouveauNom });
                common.popUp_Stop();
                await actualiserTableau();
            }, { once: true });
        });
    }

    function ouvrirModalSupprimer(item) {
        common.popUp_Active("Confirmation de suppression", "attente", (bnt) => {
            bnt.style.display = "";
            bnt.textContent = "Supprimer";

            const popupBody = document.getElementById("popup-body");
            popupBody.innerHTML = `<p style="text-align:center;">Supprimer définitivement <strong>${item.nom}</strong> (${item.code}) ?</p>`;

            bnt.addEventListener("click", async () => {
                await common.socketAdminAsync("removeObjetCatalog", { code: item.code });
                common.popUp_Stop();
                await actualiserTableau();
            }, { once: true });
        });
    }

    // =========================================================================
    // 2. Affichage et mise à jour du catalogue
    // =========================================================================
    function renderTableau() {
        const filtre = searchInput.value.trim().toLowerCase();
        tbody.innerHTML = "";

        listeCatalog
            .filter(item => !filtre || item.nom.toLowerCase().includes(filtre) || item.code.includes(filtre))
            .forEach(item => {
                const tr = document.createElement("tr");
                tr.innerHTML = `
                    <td><strong>${item.code}</strong></td>
                    <td>${item.nom}</td>
                    <td>
                        <div class="actions-wrapper">
                            <button class="btn btn-edit">Renommer</button>
                            <button class="btn btn-del">Supprimer</button>
                        </div>
                    </td>
                `;

                tr.querySelector(".btn-edit").addEventListener("click", () => ouvrirModalRenommer(item));
                tr.querySelector(".btn-del").addEventListener("click", () => ouvrirModalSupprimer(item));

                tbody.appendChild(tr);
            });
    }

    async function actualiserTableau() {
        listeCatalog = await common.socketAdminAsync("getObjetsCatalog", null) || [];
        listeCatalog.sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
        renderTableau();
    }

    // =========================================================================
    // 3. Ajout d'un objet et génération incrémentale du code-barres (PPNNN)
    // =========================================================================
    function genererProchainCode(prefixe) {
        let maxId = 0;
        listeCatalog
            .filter(item => item.code.startsWith(prefixe))
            .forEach(item => {
                const idNum = parseInt(item.code.substring(2), 10);
                if (!isNaN(idNum) && idNum > maxId) maxId = idNum;
            });

        return prefixe + String(maxId + 1).padStart(3, "0");
    }

    async function ajouterObjet() {
        const prefixe = selectCat.value;
        const nom = inputNom.value.trim();

        if (!prefixe) {
            alert("Veuillez sélectionner une catégorie.");
            selectCat.focus();
            return;
        }
        if (!nom) {
            alert("Veuillez saisir un nom d'objet.");
            inputNom.focus();
            return;
        }

        const codeAuto = genererProchainCode(prefixe);
        await common.socketAdminAsync("saveObjetCatalog", { code: codeAuto, nom });
        inputNom.value = "";
        await actualiserTableau();
    }

    // =========================================================================
    // 4. Événements et initialisation
    // =========================================================================
    btnAjouter.addEventListener("click", ajouterObjet);
    inputNom.addEventListener("keydown", (e) => {
        if (e.key === "Enter") ajouterObjet();
    });
    searchInput.addEventListener("input", renderTableau);

    await actualiserTableau();
}