# When something goes wrong

| You see | What to do |
| --- | --- |
| "Design Hub needs Node.js 22.18 or newer" | Install Node.js from [nodejs.org/en/download](https://nodejs.org/en/download), then open Design Hub again. |
| "Design Hub.command cannot be opened because it is from an unidentified developer", or "Apple could not verify" | Right-click the file and choose **Open**. If macOS still refuses, open System Settings, Privacy & Security, and click **Open Anyway**. |
| "One thing first" | Click **Install developer tools**, wait for the installer to finish, then **Check again**. |
| The Milestones page does not open, or the browser says it cannot connect | The Terminal window behind it was closed. Double-click **Design Hub.command** in your project folder again. |
| A prototype shows an older version | Reload the page. If it is still old, tell Claude: "The hub shows the old version." |
| A client's address shows "Not found" right after Claude added the client | The site learns a new address within a minute. Wait a minute and reload. |
| "This link no longer works" | Each link signs in one device, then stops working. If this device is already signed in, press **Open the prototypes** (or **Open the clients**) on that page. Otherwise ask someone on the Studio side for a new link, or tell Claude: "A new link for Dana." |
| The site says to open the link you were sent | This device is not signed in, or its access ended. Open your link, or ask the studio for a new one. |
| A note says "Could not set back" something when you open a comment | The prototype has changed since the comment was left, and no longer has what the note names. The rest of the comment's view is set back. |
| Comments say "You are signed out" | Your access ended or was removed while the page was open. Ask the studio for a new link. |
| The People tab says "Sign-in emails are failing. Links still work." | The last sign-in email was not sent, often because the Resend plan's daily or monthly allowance is spent. Send links meanwhile. The line goes once an email is sent again. If it stays, tell Claude: "Sign-in emails are failing." |
| A sign-in code does not arrive | Look in the spam folder first. Codes stop for a while after 5 in an hour. Otherwise use a link: ask the studio for a new one. |
| The sign-in page has no email field | Email sign-in is off for this studio. Sign in with your link. |
| Claude says Resend has not verified the domain yet | New DNS records can take some minutes. Wait, then tell Claude: "Run the email setup again." If Claude listed records for you to add, add them first. |
| Claude sends a Vercel sign-in link | Open it and choose **Allow**. If the link has expired, tell Claude: "Send a new sign-in link." |
| You want the newest Design Hub | Nothing to do: each time you start Claude in your project, it upgrades itself and says so. Your prototypes and docs stay as they are. If Claude says the upgrade failed, tell it: "Try the Design Hub upgrade again." |
| Claude asks you to accept the Upstash terms | Open the link Claude gives and accept for your team. If Vercel lists several Upstash products, choose **Install** on **Upstash for Redis**. Don't create a database there; close that step and tell Claude it's done. |

## Where is my work?

Everything is in your project folder. Nothing lives only in Claude or only on the web. Keep the folder, back it up, or choose GitHub when you create a project so it is stored there too.

## Something else

Ask Claude. Describe what you did and what you saw; it reads the project and can run the checks itself.
