# Try team orchestration on a tiny website

## 1. Prepare two computers

1. Use your computer and one teammate’s computer.
2. Put the same updated AgentConstella source on both computers. The latest implementation is still local: cloning the existing GitHub branch alone will not include these changes. Copy your current app source folder to the second computer, leaving out `.git`, `node_modules`, `out`, `.env` and `.local`.
3. In the app source folder on the second computer, run `npm ci` once.
4. In the app source folder on each computer, run:

   ```sh
   npm run dev
   ```

5. Keep both apps open and both computers awake during this walkthrough. Use **manual IDE mode** below; a coding-agent subscription is not needed for this first demonstration.

## 2. Create an empty demo repository

1. On GitHub, create a repository named `constella-team-demo`.
2. Leave it empty: do not add a README, license or `.gitignore`.
3. Copy its Git clone URL. Use that URL wherever the instructions below say `YOUR_DEMO_REPOSITORY_URL`.
4. If it is private, give your teammate access and have them accept the repository invitation.

## 3. Create the demo folder on your computer

1. Open a terminal on your computer.
2. Run these commands. This creates a separate demo folder outside the AgentConstella source folder:

   ```sh
   cd ~/Desktop
   mkdir constella-team-demo
   cd constella-team-demo
   git init -b faiaz
   ```

## 4. Add the demo’s check file

1. Open the new `constella-team-demo` folder in your code editor.
2. Create `check.mjs` with exactly this content:

   ```js
   import assert from 'node:assert/strict'
   import { existsSync, readFileSync } from 'node:fs'

   const read = name => readFileSync(name, 'utf8')

   if (existsSync('index.html')) {
     assert.ok(read('index.html').includes('<h1>Team demo</h1>'))
     assert.ok(read('index.html').includes('href="style.css"'))
   }

   if (existsSync('style.css')) {
     assert.ok(read('style.css').includes('color: blue'))
   }

   if (existsSync('README.md')) {
     assert.ok(existsSync('index.html'), 'The combined work needs index.html')
     assert.ok(existsSync('style.css'), 'The combined work needs style.css')
     assert.ok(read('README.md').includes('Built on two computers.'))
   }

   console.log('Checks passed')
   ```

3. Save it. Do not create the website files yet.
4. In the terminal inside this demo folder, run:

   ```sh
   node check.mjs
   ```

5. Confirm that it prints `Checks passed`.

## 5. Publish the starting file to the demo’s faiaz branch

1. Replace `YOUR_DEMO_REPOSITORY_URL` below with the URL from step 2.
2. Run these commands inside the demo folder:

   ```sh
   git add check.mjs
   git commit -m "Add demo checks"
   git remote add origin YOUR_DEMO_REPOSITORY_URL
   git push -u origin faiaz
   ```

3. Open the demo repository on GitHub and confirm that `check.mjs` appears on `faiaz`.

## 6. Connect both apps to the same Supabase project

1. On each computer, open **Team workspace → Supabase connection**.
2. Enter:

   ```text
   URL: https://wqxmupkwiwkqwefiqtru.supabase.co
   Publishable key: sb_publishable_7jHF_wv_TioGrjMJOEMoZg_3E2qempi
   ```

3. Save the connection if you entered it manually.
4. Click the **Create account** tab, enter an email, password and matching confirmation, then submit. Use different emails on the two computers. If you already have app accounts, use **Sign in** instead.
5. Confirm the emails if requested, then sign in to both apps.

## 7. Create the demo team

1. On your computer, open **Team workspace → Create your team**.
2. Enter `Demo team` and click **Create team**. Your account becomes Admin.
3. Expand **Demo team settings**.
4. Enter your teammate’s app email, choose **Member**, and click **Invite**.
5. On your teammate’s computer, click **Accept invitation** in Team workspace.
6. Select `Demo team` on both computers. In your team settings, confirm your teammate’s role is **Member** and their level is **Junior**.

## 8. Open and share the demo project from your computer

1. In your app, open **Projects → Open folder** and select the demo folder containing `check.mjs`.
2. Open **Project settings**.
3. Set **Test command** to:

   ```sh
   node check.mjs
   ```

4. Set the IDE command to your installed editor, such as `code` for VS Code or `zed` for Zed. Leave other settings at their defaults and save.
5. Open **Team workspace → Demo team settings → Share a local project**.
6. Select the demo project, enter `faiaz` as **Integration branch**, and enter `My computer` as **Runner name**.
7. Click **Share project for team work**.
8. Select the shared demo project and confirm **This computer is connected**.

## 9. Connect your teammate’s copy

1. On your teammate’s computer, open a terminal in a folder where they keep projects.
2. Replace the repository URL and run:

   ```sh
   git clone --branch faiaz YOUR_DEMO_REPOSITORY_URL constella-team-demo
   ```

3. In their app, use **Projects → Open folder** to open that cloned folder.
4. In its **Project settings**, set **Test command** to `node check.mjs`, set their IDE command, and save.
5. Return to **Team workspace**, select `Demo team` and the shared demo project.
6. Under **Work from your computer**, select their local demo clone.
7. Enter `Teammate computer` and click **Connect this checkout**.
8. Confirm that both apps show **2 connected computers**. Click **Refresh team** if needed.

## 10. Create one shared task and its tree

1. On your computer, expand **Create shared task**.
2. Enter:

   ```text
   Title: Build the demo website
   Description: Create one HTML page and its stylesheet on two computers, then combine and review them.
   Acceptance criteria: Opening index.html shows a blue heading saying Team demo.
   ```

3. Leave prerequisite tasks and required files empty. Click **Create task**.
4. Select the task and click **Import shared tree for local planning**.
5. Click **Open original tree editor & AI planning**.
6. Select the existing agent node. Change its title to `Create page`, its prompt to `Create index.html with the Team demo heading and a link to style.css.`, and **Acceptance** to **Accept manually**.
7. Use **Add a step → Agent task** twice to add these two nodes. For each, set **Acceptance** to **Accept manually**:

   ```text
   Title: Create styles
   Prompt: Create style.css that makes the heading blue.

   Title: Check combined website
   Prompt: Verify index.html and style.css are both present, then create README.md containing Built on two computers.
   ```

8. Remove the original connection from `Create page` to the human-review node: select that connection and choose **Delete connection**.
9. Drag between the nodes’ connection dots to make exactly this tree. Keep the existing Start → Create page and human-review → End connections:

   ```text
             ┌─ Create page ───┐
   Start ────┤                 ├─ Check combined website ─ Human review ─ End
             └─ Create styles ─┘
   ```

10. Confirm **Graph is valid**, then click **Save changes**.
11. Return to Team workspace, select the task and click **Publish tree from local editor**.
12. On your teammate’s computer, refresh and select the same task. Confirm that both apps show the same tree.
13. On your computer, select `Create page`. Under **Node assignment → Assigned teammate**, choose your own account. The choice saves immediately.
14. Select `Create styles` and assign it to your teammate.
15. Assign `Check combined website` and the human-review node to your own account.
16. On your teammate’s computer, refresh and confirm that `Create styles` shows their email. The nodes assigned to you should be read-only for them.

## 11. Start two independent nodes

1. On your computer, select `Create page` using **Selected workflow step**.
2. Under **How to work**, choose **Work manually in my IDE**.
3. Click **Open a manual work session**, then **Open local workspace in IDE**.
4. On your teammate’s computer, select `Create styles`, choose **Work manually in my IDE**, and open a manual work session and its local workspace.
5. Look at the shared tree: both nodes should show `running` at the same time, while `Check combined website` remains blocked.

## 12. Make one file on each computer

1. In the isolated workspace opened for **your Create page node**, create `index.html`:

   ```html
   <!doctype html>
   <html lang="en">
     <head>
       <meta charset="UTF-8">
       <title>Team demo</title>
       <link rel="stylesheet" href="style.css">
     </head>
     <body>
       <h1>Team demo</h1>
     </body>
   </html>
   ```

2. In the isolated workspace opened for **your teammate’s Create styles node**, have them create `style.css`:

   ```css
   body { font-family: sans-serif; padding: 40px; }
   h1 { color: blue; }
   ```

3. Save both files in their respective node workspaces, alongside `check.mjs`.
4. In each app, select that person’s node and click **Finish step & run checks**.
5. Wait for successful checks and submitted results.
6. On your computer, select each of the two finished nodes and click **Accept exact result**.
7. Confirm that `Check combined website` becomes ready only after both results are accepted.

## 13. See both people’s files arrive together

1. On your computer, select `Check combined website`.
2. Choose **Work manually in my IDE**, open a manual work session, then open its local workspace.
3. Confirm that this new workspace already contains both `index.html` and `style.css`, even though they were created on different computers.
4. Open this workspace’s `index.html` in a browser. Confirm that **Team demo** appears in blue.
5. In this same workspace, create `README.md` containing:

   ```text
   Built on two computers.
   ```

6. Save it, return to the app and click **Finish step & run checks**.
7. After successful checks, click **Accept exact result**.

## 14. Approve the human review

1. In Team workspace, select the human-review node.
2. Enter `Both contributions are present and the heading is blue.` in **Decision note**.
3. Click **Approve shared review**.
4. Confirm that the workflow reaches End and is ready to integrate. The task should still be In progress until the next step.

## 15. Publish the completed demo to faiaz

1. On your computer, click **Integrate & publish to faiaz**.
2. Wait for the checks and remote verification to finish.
3. Confirm that the task shows **Done** on both computers.
4. Open the demo repository on GitHub and select `faiaz`.
5. Confirm that it contains `check.mjs`, `index.html`, `style.css` and `README.md`.
