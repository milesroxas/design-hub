# Set up, once

## 1. Install Node.js

Design Hub runs on Node.js, a free program.

1. Open [nodejs.org/en/download](https://nodejs.org/en/download).
2. Download the macOS installer and open it. Accept every default.

## 2. Get Design Hub

1. Open [github.com/milesroxas/design-hub](https://github.com/milesroxas/design-hub).
2. Click the green **Code** button, then **Download ZIP**.
3. Double-click the ZIP. Move the folder it makes somewhere you will keep it, such as Documents.

## 3. Open the Design Hub app

1. In that folder, right-click **Design Hub.command** and choose **Open**. macOS asks once whether to open it; choose **Open** again. After that, a double-click works.
2. A Terminal window opens and stays open. Leave it; closing it closes Design Hub. Your browser opens the Design Hub page.
3. If the page says **One thing first**, your Mac needs Apple's free developer tools. Click **Install developer tools**, let the installer finish, then **Check again**.

## 4. Create your first project

1. **Project name**: the product or site, for example "Acme website".
2. **What is this project?** Tick every one that applies: **Product** for app screens, **Website** for pages on a CMS, **Brand collateral** for social posts, slides and print. A full-service client gets all three. With **Website**, pick where the site is built (Webflow, Payload, WordPress or EmDash), and for Payload or WordPress, the front end. Not sure yet? Leave the platform empty; you can set it later.
3. Click **Continue**. On **Where should it live?**, **This computer** is the simplest. Choose **This computer and GitHub** if your team already works there; the page walks you through signing in.
4. Leave **More options** closed unless someone gave you a TypeSafe API key or a Conductor branch.
5. Click **Create project**. Setup takes a minute or two. When the page says your project is ready (for "Acme website", **acme-website is ready**), click **Open Design Hub**.

Your browser shows the **Milestones** page with a sample for each kind of work you ticked. That is your project.

## 5. Install Claude Code

Claude Code is the app you talk to. Download it from [claude.ai/download](https://claude.ai/download) and sign in.

On the page that says your project is ready, click **Work with Claude**. It opens Claude and copies your project's location. Paste that when Claude asks which folder to work in.

## Coming back later

Your project folder has its own **Design Hub.command**. Double-click it: a Terminal window opens, and your browser opens the project's **Milestones** page. Keep the Terminal window open while you work; closing it stops the hub.

## Email sign-in, when you want it

People sign in with the one-time link you send them. Your studio can also let them sign in with a code sent to their email: tell Claude "Turn on email sign-in for my studio." You need a Resend account (the free plan is enough) and a few minutes. [Share a link](sharing.md#sign-in-by-email) has what Claude asks for, what a client sees, and how to turn it off.
