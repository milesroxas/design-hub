# What changed in the Design Hub app

One entry per version, newest first, in plain words for the people who use the app. The entry
is what the app shows under "What's new" when an update is ready, and what the release on
GitHub says. A release without an entry does not build.

## 0.3.14

- Picking a project leaves the project list open, so you can pick from it next. The list closes once you open a prototype, a presentation, a tool or a guide.
- Attach PDFs to a message, up to 20 MB each: from the plus menu, by pasting, or by dropping them on the chat.
- The message box names the model and effort, and a click on them lists the others. The plus menu is only for attaching files and using a skill.
- On a project's page, each milestone's status is a colored chip beside its name, its pictures start right under them, and Guide is beside the prototype's name.
- An amber circle beside a name shows where Claude is waiting for you. Point at it to see what it means.
- Change a prototype's status and who can see it from its More menu.
- Your studio's comments on a prototype now show in the app, where you can answer and resolve them, and you can reply to comments on presentations. To add and answer comments, update your studio first.
- New in your projects once they update: a page composer, which builds pages of a Payload website from the website's own blocks. Ask Claude to set it up. Its copy is edited as it reads, with / for a heading or a list.

## 0.3.13

- Always allow now covers deleting files in the project and temporary files, so Claude can clean up after itself without asking each time. Deleting anything else still asks every time.
- When a long command deletes something, the question shows that part first.
- Drop an image anywhere on the chat to send it with your message.
- A long command in the chat ends in dots, so the chat no longer scrolls sideways.

## 0.3.12

- Ask Claude no longer stands beside a button that does the same job. It shows only if the job stops partway, and hands over what went wrong.
- Other projects has its own place in the studio menu, and you can put a project in a studio from its More menu. Nothing is shared.
- A new chat no longer repeats the project's name and the rules you see elsewhere.
- A menu with no room beside it opens the other way, so the window's edge no longer cuts it off, and it grows from the button you pressed.

## 0.3.11

- The project list shows your work in place of your chats by date: the studio at the top, then its clients, their projects, and each project's prototypes and presentations. A prototype opens at its latest chat, or the one that needs you, and its other chats are in the chat's More menu. Chats in no project are under Chats.
- Add, at the top of the list, holds every way to get a project: make a new one, add a client, bring one from the studio, or open a folder on this Mac.
- Start a chat without a project: pick No project in a new chat, or New chat without a project in ⌘K. Ask about any project on this Mac, or have Claude start a new one or clone a repo. To change a project, Claude opens it and carries on in a new chat there.
- When Claude asks before a step, you can choose Always allow, and it stops asking for that in the project. Deleting always asks. Settings lists what you allowed, and Ask again undoes it.
- Every chat now says which Claude model and effort it uses: beside the message box for your next message, and under each message you sent.
- Text, icons and buttons in the app are slightly bigger. Your prototypes and presentations keep their size.
- The foot of the list says how many studios and projects are on an older Design Hub, and Settings updates them. An update is not saved to GitHub for you.
- Remove from the list now works for every project. Some used to come straight back.

## 0.3.10

- The project list now closes whenever you open a project, a prototype, a presentation or a guide, from any page or from Search. Before, only a click on a project in the list closed it. Going to a chat leaves the list as it is.

## 0.3.9

- Opening a project from the project list closes the list, so the project gets its room. ⌘B, or the button at the top left, brings it back.

## 0.3.8

- The studio page's other buttons no longer need Claude either: finish adding a client, set up Internal, make the GitHub access changes, update the studio, and turn on email sign-in. As before, the app asks you first, shows each step, and Ask Claude can take it over.
- Work on this opens the project's own page, with its prototypes. Before, it opened the last chat you had in that project.
- Claude's panel has a fill and no outline, and the message box has rounder corners, as in Surface.

## 0.3.7

- Work on this, New project and New client on a studio page no longer need Claude, so they use none of its tokens. The app asks you first, shows each step, and opens the project. If a step stops, it says why, and Ask Claude hands it over. You can also ask Claude from the start.

## 0.3.6

- When Claude makes a presentation, it opens by itself beside the chat, and the project list closes to give it room. ⌘B brings the list back.

## 0.3.5

- Show whole page makes the artboard itself as tall as its page, where it stands. It no longer opens a picture over the canvas. Pick its size again, or press ⌘Z, to go back.
- ⌘Z undoes what you do on the canvas, one step at a time: moving, resizing, adding or removing an artboard, and changes to styles and words you have not kept. ⇧⌘Z does it again. What you kept, and changes in Controls, stay.
- When Claude asks you something, such as while setting up a presentation, pick an answer in the chat or type your own. Before, the question showed as a failed step.

## 0.3.4

- After the app was force-quit or crashed, a project you opened again could stop at the next change to its files. It now keeps running.

## 0.3.3

- Opening a prototype no longer leaves a plain white page. It happened when Design Hub updated itself in a project that was already open: the app now notices and starts the project again by itself.
- A prototype, a presentation, a guide and each size on the canvas stay behind a loading screen until their styles, fonts and pictures are in, then fade in whole. The same goes for a page that loads itself again. One that does not come says so, with a Reload button.
- The window opens with the list, the chat and the prototype together, and a chat that is still being read no longer says that it is new.
- Pick your project's tokens in Styles. A value that is a token shows its name, and a click lists the others of its kind. Unlink it to type a value of your own. Spacing, type sizes, line heights, weights and border colors can be tokens now, and each side of a padding or margin has its own.
- Removing an artboard from the canvas asks you first.
- Showing or hiding the project list no longer moves the chat and the prototype up or down. The window has one top bar, slimmer than before and always the same height, and everything else stays under it. The list's button, New chat and Search stay in their place too.
- The menu of clients shows their names only, with no icons beside them. Show chat is words only too.
- A project has one page, and the hub no longer opens inside the app with a menu, search and settings of its own. The page lists every milestone with its status, the question it answers, its guide and its prototypes, each with its date. What the client already saw is one click away under it.
- The same page opens beside a chat: press the project's name above a prototype. Pick another prototype there and it opens in place, and the chat stays.
- Guides open as the words alone. Show comments and Guide are in a prototype's menu. Open in the browser shows the project's hub, with its filters and the client's view.
- A project's page uses the whole window. Sections with few prototypes stand side by side, with larger pictures, in line with the project's name.

## 0.3.2

- Settings, at the bottom of the list or with ⌘ and the comma key. Check for updates there, see whether Claude Code is signed in on this Mac, and choose light, dark or the same as your Mac.
- The app's version is at the bottom of the list. Click it to see what each version brought.
- Hide the project list or the chat and it is gone: no strip stays behind. The list's button, New chat and Search stay on the line of the window's own buttons. Hide the chat with its ×, and Show chat above the prototype brings it back. ⌘B and ⌘J do the same.
- Drag the left edge of the properties or the controls beside a prototype to make them wider, as with the list and the chat. The width is kept, and a double-click on the edge sets it back.
- A prototype's controls stand in rows again. In 0.3.0 and 0.3.1 they lay over each other.
- A chat is named after the first sentence of its first message, and a long name ends on a whole word.
- The project list is quieter. A chat that needs you, is working or is done has a colored sign in place of its time, beside its name. The small pictures are gone, so names line up down the list.
- Open this chat in Terminal is gone from the chat's menu.
- Duplicate a presentation and the copy opens. Before, the hub could open in its place.
- Buttons that asked you to copy a prompt can now open this app with the request ready to send: New client, Work on this, Turn on email sign-in and the rest. You read it and press Send. The next request takes the place of one you have not sent, and keeps what you wrote. The first press on your studio page asks whether to use the app or copy a prompt, and you can change that in the page's Settings.
- Chat with Claude without a project, for studio work such as setting up a new client. Those chats are under Studio in the list.
- Use your own Claude API key instead of signing in: add, replace or remove it in Settings. It is kept in your Mac's Keychain and given only to Claude Code.

## 0.3.1

- Every project is in the list again. With All clients picked, the list now starts with all your projects, and says which client each one is for. Before, a project with no chats did not show there.

## 0.3.0

The window is new. Your projects and chats are all here, and a chat you had open is where you left it.

- Every chat of every project is in one list on the left. What needs you is at the top, then today, this week and earlier.
- Move between projects without waiting. A chat opens at once, its project starts behind it, and you can write meanwhile: your message goes when the project is ready. Claude keeps working in the project you left.
- Clients: pick one above the list to see only its projects and chats, with a picture of each prototype.
- Search, or ⌘K, finds any chat, prototype, project or client.
- The prototype a chat is about is beside it, ready to use. The arrow above it opens the canvas, to pick a part and change it.
- Drag the edge of the list or the chat to make it wider. Drag it far enough in and it folds to a strip.

## 0.2.1

- Titles in the window are a little smaller, the same as in the hub.

## 0.2.0

This version works with Design Hub 0.20.0, which your project gets by itself in its next new Claude session.

- New presentation, in the Prototypes list, starts one with Claude: it asks what it is for, then makes the first slides.
- Presentations: open one and edit it right in the app. Move and resize things, type over words, drag slides into order, and drop in pictures and videos. Every change saves by itself, and undo takes it back.
- Share, on a presentation: choose who can see it (your studio, the client, anyone with the link, or anyone with the link and a password), publish it, or export a PDF. A link for people who do not sign in needs your studio's site updated once.
- Versions, on a presentation: go back to how it was earlier. Undo returns to now.
- Present: the slides fill the screen, and your notes, with the next slide, are in a window only you see. With a second screen the slides go there. The arrow keys, a clicker or the buttons beside your notes move them, and Esc ends it.
- Several chats: each has a tab, and the clock button opens an earlier one. Claude works in one at a time, because they all change the same files. Revert stays with the chat that changed the files last.
- The window has a new look, the same as the hub's pages.

## 0.1.6

- Show whole page is now sharp on a Retina screen. Your project needs Design Hub 0.19.5, which it gets by itself.
- Pictures from a chat you cleared or reverted no longer pile up on your Mac: the app deletes each one 30 days after it was made. A picture the chat still shows stays.

## 0.1.5

- The files Claude exports now show together under its answer, and each small picture shows the whole post.

## 0.1.4

- The PNGs and PDFs Claude exports now show in the chat as cards. Click one to open the file, or show it in the Finder. Your project needs Design Hub 0.19.4, which it gets by itself.

## 0.1.3

- A picture Claude takes of a prototype now shows in the chat as a card. Click it to open the picture, or show it in the Finder.
- Show whole page opens a picture of the page you can scroll, so an opening as tall as the window keeps its real height.

## 0.1.2

- This version opens projects on Design Hub 0.19, which the version before it refuses. A project on an older Design Hub has to update first.
- Canvas: a prototype's sizes and variants side by side, to pan and zoom.
- Click anything on an artboard to select it, then ask Claude to change just that. Double-click words to type over them.
- Styles: set an element's size, color, spacing and type by hand. Nothing is saved until you press Keep, and Revert puts it back.
- Controls: a prototype's own controls now sit beside Styles, so they no longer cover the page.
- When a project's hub stops, the app says so and can start it again.

## 0.1.1

- The app now looks for a new version every few hours while it is open, not only when it starts.
- The update notice has a "What's new" list, so you can see what a version brings before you restart.

## 0.1.0

- The first version: open a Design Hub project, see its hub in the window, and chat with your own Claude Code beside it.
- Claude asks before it pushes or does anything else outside the project. You can stop an answer with Esc and revert a turn that changed files.
