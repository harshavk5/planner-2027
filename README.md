# My 2027 rebrand planner

A pastel daily planner for 2027 that works on phone and laptop. It has daily, weekly and monthly pages, habits with streaks, a study timer, journal, money tracker, vision board, word jars and a brain dump.

The planner is one HTML file with no framework and no build step. A small Cloudflare Worker adds a passcode, saving, picture uploads and live sync between your devices.

## Just try it

Clone the repo and open `rebrand-planner.html` in your browser. Entries save in that browser only, and picture uploads are off.

```bash
git clone https://github.com/harshavk5/planner-2027.git
```

## Run the full version on your computer

You need [Node.js](https://nodejs.org) 22.19 or newer. You don't need a Cloudflare account for this part.

1. Install the tools:

   ```bash
   cd planner-2027
   npm install
   ```

2. Create a file named `.dev.vars` with a passcode of at least 8 characters. Git ignores this file.

   ```
   PASSCODE=choose-something-long
   ```

3. Start it:

   ```bash
   npm run dev
   ```

4. Open the address it prints with `/login` on the end, usually `http://localhost:8787/login`, and enter your passcode.

## Put your own copy online

You need a [Cloudflare account](https://dash.cloudflare.com/sign-up).

1. Sign in:

   ```bash
   npx wrangler login
   ```

2. Deploy. This prints your planner's web address.

   ```bash
   npm run deploy
   ```

3. Set your passcode. Type it when asked. Use something long, because anyone with the address can reach the sign-in page.

   ```bash
   npm run passcode
   ```

4. Open your address with `/login` on the end, on each device, and enter the passcode.

To update later, change the files and run `npm run deploy` again. Your entries stay.

## Who can see what

`REVIEW` in `wrangler.jsonc` controls the main link:

| `REVIEW` | Main link | Your own planner |
| --- | --- | --- |
| `"on"` (as shipped) | Opens a blank review copy for anyone. Their entries stay in their own browser. | Sign in at `/login` |
| `"off"` | Asks for the passcode | Sign in on the main link |

Deploy again after changing it. Your saved entries need the passcode in both cases.

## Good to know

- One deployment is one planner. Everyone with the passcode shares the same entries.
- To sign out every device, run `npm run passcode` and set a new passcode. This also works if you forget the old one.
- After 8 wrong passcodes, that connection has to wait 15 minutes.
- Pictures can be up to 10 MB each.
- Reminders only chime while the planner is open. Use **Get calendar file** in **Make it mine** for phone alerts.
- Entries are stored in your Cloudflare account and are not end-to-end encrypted. **Download my planner** in **Make it mine** saves your entries as a file, without the pictures.
- Deleting the Worker in Cloudflare deletes everything saved in it.

## Make it yours

Name, city, quotes, habits, reminders and stickers can all be changed inside the planner. For deeper changes, edit `rebrand-planner.html`:

- **Colours:** the `:root` line at the top of the styles
- **Starting quotes, habits and reminders:** `DEF`
- **Brain dump boxes:** `BRAIN`

To use a different web address, change `name` in `wrangler.jsonc` before your first deploy. Changing it later creates a new, empty planner.

## Files

| File | What it is |
| --- | --- |
| `rebrand-planner.html` | The planner |
| `src/worker.js` | Passcode, saving, pictures and live sync |
| `src/client.txt` | Connects the planner page to the Worker |
| `src/login.html` | Sign-in page |
| `wrangler.jsonc` | Cloudflare settings |
| `planner-2027.html` | An earlier, separate planner that works on its own |

## License

[MIT](LICENSE). You can use, change and share this, as long as you keep the copyright notice.
