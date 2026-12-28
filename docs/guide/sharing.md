# Share a link

> Share this with the client.

Claude checks the work, puts it on your studio's private site, and writes you a handover message. Each person signs in with their own link.

## Your studio

A studio is one private site for all your clients. Each client gets an address of its own, such as `acme.example.com`, and every project you share with that client sits below it, such as `acme.example.com/rebrand/`. A client signs in once on their address and sees every project you have shared with them. They never see another client's anything.

You and your team sign in at `studio.example.com`. Its **Clients** page lists every client with its projects. A project's row takes you into it with one click, already signed in, in a new tab. Click a client to open its page: its projects, its people, and **Open hub**, which takes you to the client's own address the same way. On a client's address, **Studio**, at the top of the sidebar, takes you back here. Your clients never see it. You manage people there too: each client's, and your studio's own under **Team**. A client never reaches this page.

You set up a studio once. Claude needs from you:

1. **A Vercel account.** Claude gives you a sign-in link. Open it, choose **Allow**, and Claude carries on by itself. No Terminal.
2. **A domain** your clients' addresses go under, such as `example.com`, and where its DNS is managed.
3. **The people store.** It keeps who can sign in and their comments. It is Upstash for Redis, or Postgres if you ask for it: a new free Neon database, or a Postgres database your team already has on Vercel, such as Neon or Supabase. Vercel asks you to accept the provider's terms in your browser, once per team. Claude gives you the link; if Vercel lists several Upstash products, pick **Upstash for Redis**. See [Comments](comments.md).

Claude asks before anything that creates or deletes something on your account, or changes your DNS.

To start, open Claude Code in any of your Design Hub projects and paste this, with your domain:

```text
Set up my Design Hub studio at studio.example.com, on my Vercel account.

Use the miles-deploy skill.

Ask me every question with the question tool, with choices wherever there are any, before you create anything.
```

When it is done, Claude gives you your own sign-in link for `studio.example.com`. Open it on your computer: it is your way into the studio.

## A new client

> Add Acme as a client. Their first person is Dana.

Claude adds the client's address and gives you one link, for Dana. You need none: Acme is on your studio page, and you open it from there. If Acme's row says **Waiting for its address**, the address is not ready yet: open Acme, press **Ask Claude** and have Claude finish it. Claude asks how long access lasts for the client: three months, six months, or open-ended. You can change it for one person later.

Each project is then put under its client once:

> Share this project with Acme as "rebrand".

Pick a project name that is fine for the client to read: it is part of the address.

### A new client and its first project, in one go

On your studio page, press **New client** at the top of **Clients**. On a Mac it can open the Design Hub app with the request ready to send. Without the app it copies a prompt: open Claude Code without picking a folder and paste it. The prompt is this, with your studio's address:

```text
Set up a new client in my Design Hub studio at studio.example.com: a new project for them, the client added to the studio, the project linked to the client and shared.

Use the miles-design-hub skill. If it is not installed globally, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y

Ask me every question with the question tool, with choices wherever there are any, before you create anything.
```

Claude asks for the names once, and everything else as choices you click. Then it does every step above: the client's address, the project, putting it under the client, and the first share. You get one link, for the client's first person. Send it to them; do not open it yourself.

## What reviewers see

Someone who opens the address without signing in sees a short page that says to open the link they were sent. Their link shows who it is for and a **Continue** button. After it: the client's **Projects** page, and in each project the **Milestones** page, each prototype they may see, each walkthrough, and **Controls**. Nothing else is on the site, and search engines are kept out.

## Which prototypes a client sees

Every prototype starts **Internal**: only your studio can open it. When one is ready for the client, open the project's **Milestones** page on the shared site, click the prototype's milestone, and turn on the switch at the end of the prototype's row; it is then **Client-facing**, and clients see it listed and can open it. A prototype with no milestone, or a tool, has its switch on its own row. Turn the switch off and it is internal again, for everyone, at once. A client never receives an internal prototype's page, code, text or images: it is not hidden on their screen, the site refuses it.

## A link for a presentation

A presentation can also go to people who do not sign in. Open it in the Design Hub app and press **Share**, or ask Claude.

| Who can see it | Who opens it |
| --- | --- |
| **Internal** | Your studio, signed in. |
| **Client** | Your studio and the client's people, signed in. |
| **Public** | Anyone with the link. |
| **Password** | Anyone with the link and the password you set. |

A public or password link shows that one presentation and the prototypes on its slides, and nothing else of the project. Your notes and the comments are not in it. Press **Publish** after you change the slides: the link shows what was last published, and publishing updates the rest of the project too.

Going back to Internal or Client ends the link for good. A copy someone already saved, or a PDF, stays with them.

Studios set up before these links existed need one update first. Ask Claude to update the studio.

## What a client can change

A client-facing prototype still keeps its controls inside the studio until you share them.

- **Dials.** Open **Controls** on the prototype. Beside each dial is an eye. A dim, struck eye means internal: the client's panel does not have that dial, and the prototype uses its starting value. Click the eye and it turns bright: the client has the dial. Click again to take it back. The **View** tools (theme, reduce motion, speed), where a prototype has them, have no eye: a client always has them.
- **Variants.** At the end of the picker is an eye. Click it, then click each variant the client should be able to flip between; a green dot marks them. Click **Done**. With one variant marked the client sees that one and no picker. With none marked they see the first.

Both are kept on the shared site, like the prototype's own switch, and apply to everyone on that client's side at once. To see the prototype as a client gets it, open **Controls** and press **Client view** at the bottom. The page loads again as a client's: the eyes are gone, and only the shared dials and variants remain. A note at the top says Client view is on; press **Leave** on it, or **Leave Client view** in Controls, to go back. A prototype that is still internal shows as missing there, as it does for a client. Only your studio has this; a client never sees it.

An internal dial is left out of the client's panel, not out of the page: its name can still be found in the page's code by someone who looks. Do not put anything secret in a dial's name.

Walkthroughs are the exception: every walkthrough, and every feature's name, reaches everyone signed in, clients included, whatever the switches say. Do not write about internal work in a walkthrough until the client may see it.

**Client view**, at the top of the **Milestones** page, shows the page exactly as a client gets it. A note at the bottom says Client view is on; press **Leave** to go back. It is the same Client view as the comments' and the one in a prototype's **Controls**, so turning it on in one place turns it on in the others.

The switches on your own computer (while you work with Claude, before sharing) only change that computer's copy. The shared site keeps its own: set them there.

## What to send

Add each person on your studio page: click the client, press **Add person** under **People**, type their name and press **Create link**. The People tab in a project's comments does the same. Or ask Claude:

> Add Dana from Acme as a client.

Switch on the prototypes the client should see first. Then send each person their own link, with Claude's handover message: which prototype to open first, where the walkthrough is, and that **Controls** is the round button at the top. Never send one person's link to someone else: whoever opens it first signs in as that person.

## What a client does with their link

They open it and press **Continue**. That signs in the device they are on, and it stays signed in until their access ends. The link then stops working, so a used link opens nothing. Until it is used, whoever opens it first signs in as that person, so send it only to them. An unused link lasts 14 days.

## Getting back in

- **Another device**, such as a phone as well as a laptop: they ask you for a new link. Press **⋯** on their row and choose **New link**, under the client's **People** on your studio page or in the People tab, or ask Claude: "A new link for Dana." Their other devices stay signed in.
- **A link that stopped working**, or that they lost: the same, a new link.
- **A lost or shared device:** press **⋯** on their row and choose **Sign out everywhere**. Every device they had signs out within five minutes, and you get one new link to send.
- **Their access ended:** press **⋯** on their row and choose **Change access**, then send a new link.
- **With email sign-in on**, a person with an email on their row signs in on any device alone, with a code. See [Sign in by email](#sign-in-by-email).

## Sign in by email

Email sign-in is a second way in, beside links. It is off until you turn it on, and links keep working either way. With it on, a person who has an email on their row signs in alone: they type their address on the sign-in page, get an 8-digit code by email, and type it in. They land on the page they opened, such as a prototype you sent them. A code lasts 10 minutes. Someone with no email on their row still signs in by link only. The studio's own people get their code on any client's address as well as on the studio's. Adding a person with an email also mails them their link and the address to sign in at, unless you untick **Email them the link** under **Options**.

The People tab says which it is. With email off it has **Turn on email sign-in**: press it and have Claude do it. Or ask Claude:

> Turn on email sign-in for my studio.

Your studio needs Design Hub 0.14.0 or newer first. If it is older, Claude says so and changes nothing: ask Claude to move the studio to the newest Design Hub, then turn email on.

Claude needs from you:

1. **A Resend account**, at [resend.com](https://resend.com). The free plan is enough. It may be one another of your sites already sends from.
2. **A full-access API key** from that account, in a file. In Resend, open **API Keys**, press **Create API key**, choose **Full access**, and copy the key into a plain text file on your computer. Claude asks for the file's location, never the key itself. The first run copies the key into your studio folder, so you can delete the file after it. The site gets a key of its own that can only send.
3. **Who the mail is from**: a name and an address at your domain or below it, such as `North Studio <signin@mail.example.com>`. A domain Resend has already verified is used as it is. A new one needs DNS records: Claude adds them on Cloudflare and asks first; on any other DNS host it lists them for you to add, then runs the setup again.
4. **An address for a test mail.** Nothing changes on the site until that mail is sent.

To turn it off, ask Claude: "Turn off email sign-in." Links work as before.

**Limits.** Resend's free plan sends 3,000 mails a month and 100 a day, for the whole account, so a site that already sends from it shares them. One person gets 5 codes an hour at most. When the allowance runs out, codes stop arriving and invites are not mailed; links still work. If sign-in emails fail, the People tab says "Sign-in emails are failing. Links still work." until the next one is sent.

**What a client needs.** The code form works in Safari 14 or newer and any current browser. A press shows no busy state: the next page simply loads.

**An optional extra.** The site already limits sign-in tries itself, on every plan. To stop a flood before it reaches the site, you can add a Vercel Firewall rate-limit rule on the paths under `/_gate/`. It is free on Hobby and billed by usage on Pro. Claude can set it up if you ask.

## Your own link

Setting up the studio gives you your first link, for `studio.example.com`. It signs in one device, like everyone's. Your own row on the studio page has no **New link**, so you cannot make yourself a link there. For another device, or if you lost it:

- **Ask Claude:** "A new studio link for me." Claude makes one from your computer and gives it to you. It finds you in your studio's list of people (your id is also `owner` in the studio folder's `studio.json`).
- **Ask someone else in your studio:** on the studio page they open **Team** in the sidebar, then **⋯** and **New link** on your row.

Your studio's people are added the same way, on **Team** in the sidebar. They sign in at `studio.example.com` and see every client, so add only people from your own studio there. Someone from a client is added under that client.

## Updating the link

Every time you say **share**, the same address shows the latest work. Everyone stays signed in. A share that stops part way changes nothing: the address keeps showing the last work until the new one is fully up.
