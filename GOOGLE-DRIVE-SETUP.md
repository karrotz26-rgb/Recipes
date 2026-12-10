# Setting up Google Drive sync

This is a one-time setup, about 15 minutes. When it's done, your recipes are saved to a **Recipe Box** folder in your Google Drive and stay the same on your phone and computer.

You need two things:

1. **The app at a permanent web address.** Google's sign-in only works from a site you've approved.
2. **A Google "client ID"**, a free code from Google that lets the app ask to use your Drive.

---

## Step 1: Put the app online with GitHub Pages

1. On GitHub, open this repository and go to **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to *Deploy from a branch*.
3. Pick the branch the app is on and the **/ (root)** folder, then **Save**.
4. After a minute or two the page shows your link. It will be:
   **`https://karrotz26-rgb.github.io/Recipes/`**

Open that link to check the app loads.

## Step 2: Create a Google Cloud project

1. Go to <https://console.cloud.google.com/> and sign in with the Google account whose Drive you want to use.
2. Click the project picker at the top, then **New project**. Name it `Recipe Box` and click **Create**. Make sure it's the selected project afterwards.

## Step 3: Turn on the Google Drive API

1. In the search bar at the top, type **Google Drive API** and open it.
2. Click **Enable**.

## Step 4: Set up the sign-in screen

1. Search for **Google Auth Platform** (it may also appear as **OAuth consent screen**) and open it. Click **Get started**.
2. **App name:** `Recipe Box`. **User support email:** your email. Click **Next**.
3. **Audience:** choose **External**. Click **Next**.
4. **Contact information:** your email. Click **Next**, agree to the policy, and click **Create**.
5. Open **Audience**. Under **Test users**, click **Add users** and add your Gmail address, plus anyone else (family) who will use their own Drive with the app. Save.
6. Open **Data Access**, click **Add or remove scopes**, tick **`.../auth/drive.file`** ("See, edit, create and delete only the specific Google Drive files you use with this app"), then **Update** and **Save**.

## Step 5: Create the client ID

1. Open **Clients** (in older layouts: **Credentials → Create credentials → OAuth client ID**).
2. Click **Create client**. For **Application type**, choose **Web application**. Name it `Recipe Box web`.
3. Under **Authorized JavaScript origins**, click **Add URI** and enter exactly:
   **`https://karrotz26-rgb.github.io`**
   (no `/Recipes/` and no slash at the end; Google wants just the site part).
4. Leave **Authorized redirect URIs** empty. Click **Create**.
5. Copy the **Client ID**. It looks like `1234567890-abc123def.apps.googleusercontent.com`.

## Step 6: Put the client ID into the app

Either of these works:

- **Easiest for several devices:** edit `js/config.js` in this repository (on GitHub, open the file and click the pencil icon) and paste the ID between the quotes:
  ```js
  googleClientId: '1234567890-abc123def.apps.googleusercontent.com'
  ```
  Commit the change. Every device gets it automatically. The client ID is not a secret, so it's fine in a public repository.
  You can also send the ID to Claude and ask for it to be added.
- **Just this device:** in the app, open **⋯ → Google Drive sync…** and paste it into the box.

## Step 7: Connect

1. Open the app and go to **⋯ → Google Drive sync… → Connect Google Drive**.
2. Pick your Google account. Google shows a warning: **"Google hasn't verified this app."** That's expected for a personal app. Click **Continue**.
3. Allow access to *"the specific Google Drive files you use with this app"*.

The status changes to **Synced** and a green dot appears in the top bar. Do the same on your other devices; they'll pull in the same recipes.

---

## Good to know

- **What the app can see:** only files it created (the *Recipe Box* folder, `recipes.json` and the photos). It can't see anything else in your Drive.
- **Reconnecting:** for security, Google's sign-in from a web page lasts about an hour. When it runs out, the dot in the top bar turns red. Tap it and the sign-in pop-up opens and closes by itself. Your changes are saved on the device the whole time and upload when you reconnect.
- **Offline:** the app works fine without a connection and syncs when you're back online.
- **Two devices editing the same recipe:** the most recent save wins.
- **Deleting:** recipes deleted on one device are removed on the others at their next sync. Replaced photos go to your Drive's trash, where Google empties them after 30 days.
- **Don't edit `recipes.json` by hand.** Change recipes in the app.
- **Family members:** each person signs in with their own Google account and gets their own recipe box in their own Drive. Add them as test users (Step 4.5) first.
- **"Access blocked" or "origin mismatch" error:** check that the origin in Step 5.3 exactly matches the address the app is opened from (the dialog in the app shows it).
- **Testing on your computer:** add `http://localhost:8000` as another authorized origin, run `python3 -m http.server 8000` in this folder, and open <http://localhost:8000>.
