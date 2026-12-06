# Mes courses

Petite application web pour préparer les courses du mois à partir de recettes TikTok / Instagram.

- Extraction des ingrédients depuis une description copiée ou une vidéo (audio et texte à l'écran) grâce à Gemini, avec votre propre clé gratuite.
- Liste fusionnée : « 200 g crème fraîche (Pâtes carbo, Gratin) », rangée par rayon.
- Placard : « J'ai » pour ce mois, et une liste d'ingrédients toujours présents.
- Envoi dans une liste Microsoft To Do (partagée ou non).
- Mode Leclerc Drive : recherche en un clic et produit mémorisé par ingrédient.

Aucune donnée ne quitte le téléphone, sauf vers Google (lecture des recettes) et Microsoft (To Do).

## Mise en route

### 1. Installer l'appli sur l'iPhone
Ouvrez l'adresse de l'appli dans **Safari**, touchez le bouton Partager, puis **« Sur l'écran d'accueil »**.

### 2. Clé Gemini (gratuite)
1. Allez sur https://aistudio.google.com/apikey et connectez-vous avec un compte Google.
2. Touchez **« Create API key »** et copiez la clé.
3. Dans l'appli : **Réglages → Clé API Gemini**, collez, puis **Tester la clé**.

### 3. Microsoft To Do
1. Allez sur https://entra.microsoft.com (ou https://portal.azure.com) avec votre compte Microsoft personnel.
2. **Inscriptions d'applications → Nouvelle inscription**.
   - Nom : `Mes courses`
   - Types de comptes : **comptes personnels Microsoft uniquement** (ou « tous les comptes »)
   - URI de redirection : plateforme **Application monopage (SPA)**, adresse affichée dans Réglages de l'appli.
3. Copiez l'**ID d'application (client)** dans Réglages de l'appli.
4. **Se connecter à Microsoft**, puis **Choisir la liste** (les listes partagées ont 👥).

### 4. Leclerc Drive
Sur le site de votre drive, cherchez le mot **lait**, copiez l'adresse de la page de résultats et collez-la dans Réglages.

## Développement
Aucune compilation : fichiers statiques (`index.html`, `app.js`, `logic.js`, `style.css`). Hébergé sur GitHub Pages.
