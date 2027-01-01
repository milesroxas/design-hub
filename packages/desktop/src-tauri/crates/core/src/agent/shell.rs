//! A Bash command as the steps it runs, read well enough to tell what it deletes. It never
//! guesses: what it cannot read is [`Deletes::Unknown`], which asks the person every time.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

/// What a command deletes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Deletes {
    Nothing,
    /// Only files in the project, and temporary files.
    Here,
    /// Files anywhere else, work git cannot bring back, or something this cannot tell.
    Unknown,
}

/// A `$` in single quotes, which stands for itself.
const DOLLAR: char = '\u{1}';
/// Where a name made by `mktemp` stands.
const MADE: &str = "/tmp/mktemp";
const TEMP: &[&str] = &[
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
];
const SHELLS: &[&str] = &["sh", "bash", "zsh", "eval", "trap"];

/// The steps of a command, each as its words without their quotes, those inside `$(...)` among
/// them. What a heredoc holds is no step, unless a shell reads it. None: it does not read.
pub fn steps(command: &str) -> Option<Vec<Vec<String>>> {
    let mut steps = vec![];
    read(&without_heredocs(&command.replace("\\\n", " ")), &mut steps)?;
    Some(steps)
}

fn program(word: &str) -> &str {
    word.rsplit('/').next().unwrap_or(word)
}

/// The command without the text of its heredocs, each of which is only what a program reads.
fn without_heredocs(command: &str) -> String {
    let mut out = vec![];
    let mut lines = command.lines();
    while let Some(line) = lines.next() {
        out.push(line);
        let Some((before, after)) = line.split_once("<<") else {
            continue;
        };
        // `<<<` is a string, on this line.
        if after.starts_with('<') {
            continue;
        }
        let word = after.trim_start_matches('-').trim_start();
        let quoted = word.starts_with(['\'', '"', '\\']);
        let end: String = word
            .trim_start_matches(['\'', '"', '\\'])
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        if end.is_empty() {
            continue;
        }
        let run = before.split(|c: char| c.is_whitespace() || ";&|(".contains(c));
        let shell = run
            .clone()
            .any(|w| SHELLS.contains(&program(w)) || w == "ssh");
        for body in lines.by_ref() {
            if body.trim_start_matches('\t') == end {
                break;
            }
            // A shell runs it, or puts what its `$(...)` says in it.
            if shell || (!quoted && (body.contains("$(") || body.contains('`'))) {
                out.push(body);
            }
        }
    }
    out.join("\n")
}

fn read(command: &str, steps: &mut Vec<Vec<String>>) -> Option<()> {
    let text: Vec<char> = command.chars().collect();
    let mut step: Vec<String> = vec![];
    let mut word: Option<String> = None;
    // The next word is where a redirect goes, which is no word of the step.
    let mut redirect = false;
    let mut quoted = false;
    let mut i = 0;
    while i < text.len() {
        let c = text[i];
        if c == '\\' {
            let next = *text.get(i + 1)?;
            let w = word.get_or_insert_default();
            match next {
                '$' => w.push(DOLLAR),
                _ => w.push(next),
            }
            i += 2;
            continue;
        }
        if c == '"' {
            quoted = !quoted;
            word.get_or_insert_default();
        } else if c == '`' || (c == '$' && text.get(i + 1) == Some(&'(')) {
            let from = if c == '`' { i + 1 } else { i + 2 };
            let end = match c {
                '`' => (from..text.len()).find(|n| text[*n] == '`')?,
                _ => closing(&text, from)?,
            };
            let inner: String = text[from..end].iter().collect();
            read(&inner, steps)?;
            word.get_or_insert_default()
                .push_str(&format!("$({inner})"));
            i = end;
        } else if quoted {
            word.get_or_insert_default().push(c);
        } else if c == '\'' {
            let end = (i + 1..text.len()).find(|n| text[*n] == '\'')?;
            let inner: String = text[i + 1..end].iter().collect();
            word.get_or_insert_default()
                .push_str(&inner.replace('$', &DOLLAR.to_string()));
            i = end;
        } else if c == '#' && word.is_none() {
            while i + 1 < text.len() && text[i + 1] != '\n' {
                i += 1;
            }
        } else if c == '>' || c == '<' {
            // The number before it is no word either.
            if let Some(w) = word
                .take()
                .filter(|w| !w.chars().all(|c| c.is_ascii_digit()))
            {
                step.push(w);
            }
            while text.get(i + 1).is_some_and(|c| "<>&|-".contains(*c)) {
                i += 1;
            }
            redirect = true;
        } else if c.is_whitespace() || ";&|()".contains(c) {
            if let Some(w) = word.take()
                && !std::mem::take(&mut redirect)
            {
                step.push(w);
            }
            if c == '\n' || ";&|()".contains(c) {
                redirect = false;
                if !step.is_empty() {
                    steps.push(std::mem::take(&mut step));
                }
            }
        } else {
            word.get_or_insert_default().push(c);
        }
        i += 1;
    }
    if quoted {
        return None;
    }
    if let Some(w) = word.filter(|_| !redirect) {
        step.push(w);
    }
    if !step.is_empty() {
        steps.push(step);
    }
    Some(())
}

/// Where the `$(` whose text starts at `from` ends.
fn closing(text: &[char], from: usize) -> Option<usize> {
    let (mut depth, mut quote, mut i) = (1, None, from);
    while i < text.len() {
        match (text[i], quote) {
            ('\\', q) if q != Some('\'') => i += 1,
            (c, Some(q)) if c == q => quote = None,
            (_, Some('\'')) => {}
            ('\'' | '"', None) => quote = Some(text[i]),
            ('(', _) => depth += 1,
            (')', _) => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// What the steps of a command delete, run in the project at `folder`.
pub fn deletes(steps: &[Vec<String>], folder: &Path) -> Deletes {
    let mut at = Some(folder.to_path_buf());
    let mut known = HashMap::new();
    let all = steps
        .iter()
        .map(|step| deletes_step(step, folder, &mut at, &mut known));
    all.max().unwrap_or(Deletes::Nothing)
}

fn deletes_step(
    step: &[String],
    folder: &Path,
    at: &mut Option<PathBuf>,
    known: &mut HashMap<String, Option<String>>,
) -> Deletes {
    let mut words = step;
    while let Some(first) = words.first() {
        if let Some((name, value)) = assigned(first) {
            known.insert(name.into(), valued(value, at.as_deref(), known));
        } else if !matches!(
            first.as_str(),
            "{" | "}"
                | "!"
                | "then"
                | "do"
                | "else"
                | "if"
                | "while"
                | "time"
                | "command"
                | "nohup"
        ) {
            break;
        }
        words = &words[1..];
    }
    let Some((first, rest)) = words.split_first() else {
        return Deletes::Nothing;
    };
    let has = |word: &str| rest.iter().any(|w| w == word);
    match program(first) {
        "cd" | "pushd" | "popd" => {
            *at = match rest {
                [to] => valued(to, at.as_deref(), known).and_then(|to| {
                    at.as_ref()
                        .map(|at| at.join(to))
                        .filter(|p| p.is_absolute())
                }),
                _ => None,
            };
            Deletes::Nothing
        }
        // A loop's name holds a word of its list each time.
        "for" | "read" | "export" | "local" | "declare" | "unset" => {
            for word in rest {
                let name = word.split('=').next().unwrap_or(word);
                known.insert(name.into(), None);
            }
            Deletes::Nothing
        }
        "rm" | "rmdir" | "unlink" => {
            let mut flags = true;
            for word in rest {
                if flags && word.starts_with('-') {
                    flags = word != "--";
                    continue;
                }
                let path = valued(word, at.as_deref(), known)
                    .map(|p| at.as_deref().unwrap_or(Path::new("")).join(p));
                if !path.is_some_and(|p| within(&p, folder)) {
                    return Deletes::Unknown;
                }
            }
            Deletes::Here
        }
        "shred" | "trash" => Deletes::Unknown,
        "git" => {
            let gone = has("clean")
                || (has("reset") && has("--hard"))
                || (has("branch") && (has("-D") || has("-d") || has("--delete")));
            if gone {
                Deletes::Unknown
            } else {
                Deletes::Nothing
            }
        }
        "find" if has("-delete") => Deletes::Unknown,
        // What they are given is a command too.
        shell if SHELLS.contains(&shell) => {
            let mut most = Deletes::Nothing;
            for word in rest {
                let inner = word.replace(DOLLAR, "$");
                let found = match self::steps(&inner) {
                    Some(inner) => inner
                        .iter()
                        .map(|s| deletes_step(s, folder, &mut at.clone(), &mut known.clone()))
                        .max()
                        .unwrap_or(Deletes::Nothing),
                    None => Deletes::Unknown,
                };
                most = most.max(found);
            }
            most
        }
        "sudo" | "xargs" | "find" | "ssh" | "env" | "exec" | "parallel" => {
            match rest.iter().any(|w| names_deletion(w)) {
                true => Deletes::Unknown,
                false => Deletes::Nothing,
            }
        }
        _ => Deletes::Nothing,
    }
}

fn names_deletion(word: &str) -> bool {
    word.split(|c: char| c.is_whitespace() || ";&|()".contains(c))
        .any(|w| matches!(program(w), "rm" | "rmdir" | "unlink" | "shred"))
}

/// `NAME=value`, as its two parts.
fn assigned(word: &str) -> Option<(&str, &str)> {
    let (name, value) = word.split_once('=')?;
    let named = !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_alphanumeric() || c == '_');
    named.then_some((name, value))
}

/// A word with its variables filled in. None when one of them is not known.
fn valued(
    word: &str,
    at: Option<&Path>,
    known: &HashMap<String, Option<String>>,
) -> Option<String> {
    if let Some(made) = word.strip_prefix("$(mktemp") {
        let made = made.strip_suffix(')')?;
        let plain = !made.contains(['/', '$', ';', '&', '|', '(', ')', '`']);
        return (plain && (made.is_empty() || made.starts_with(' '))).then(|| MADE.into());
    }
    if word.starts_with('~') || word.contains([DOLLAR, '`', '{', '}']) && !word.contains("${") {
        return None;
    }
    let mut out = String::new();
    let mut rest = word;
    while let Some((before, after)) = rest.split_once('$') {
        // An empty one would leave `/*`.
        if word.contains('*') {
            return None;
        }
        out.push_str(before);
        let (name, left) = match after.strip_prefix('{') {
            Some(braced) => braced.split_once('}')?,
            None => {
                let end = after
                    .find(|c: char| !c.is_alphanumeric() && c != '_')
                    .unwrap_or(after.len());
                after.split_at(end)
            }
        };
        let name = name.strip_suffix(":?").unwrap_or(name);
        match (known.get(name), name) {
            (Some(value), _) => out.push_str(value.as_deref()?),
            (None, "TMPDIR") => out.push_str("/tmp"),
            (None, "PWD") => out.push_str(at?.to_str()?),
            _ => return None,
        }
        rest = left;
    }
    out.push_str(rest);
    (!out.is_empty() && !out.contains(['{', '}', DOLLAR])).then_some(out)
}

/// Whether a path is inside the project or a place for temporary files. Neither itself, nor all
/// that is in it at once, nor the project's git history.
pub fn within(path: &Path, folder: &Path) -> bool {
    let Some(path) = plain(path) else {
        return false;
    };
    // A link on the way may lead elsewhere. The last part is the link itself.
    let real = match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => real(parent).join(name),
        _ => return false,
    };
    let inside = |root: &Path| {
        [root.to_path_buf(), self::real(root)].iter().any(|root| {
            let first = real.strip_prefix(root).ok().and_then(|r| r.iter().next());
            first.is_some_and(|f| !matches!(f.to_str(), None | Some("*" | "**" | ".*" | ".git")))
        })
    };
    inside(folder) || TEMP.iter().any(|root| inside(Path::new(root)))
}

/// A whole path with its `.` and `..` worked out.
fn plain(path: &Path) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    out.is_absolute().then_some(out)
}

/// A path with the links in the part of it that exists followed.
fn real(path: &Path) -> PathBuf {
    for up in path.ancestors() {
        if let (Ok(real), Ok(rest)) = (up.canonicalize(), path.strip_prefix(up)) {
            return real.join(rest);
        }
    }
    path.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(command: &str) -> Deletes {
        let Some(steps) = steps(command) else {
            return Deletes::Unknown;
        };
        deletes(&steps, Path::new("/work/site"))
    }

    #[test]
    fn a_command_is_read_as_its_steps() {
        let read = |c: &str| steps(c).unwrap();
        assert_eq!(
            read("A=1 git commit -m \"it's; done\" 2>&1 | tail -1 > out.txt && echo 'a b' # no"),
            [
                vec!["A=1", "git", "commit", "-m", "it's; done"],
                vec!["tail", "-1"],
                vec!["echo", "a b"],
            ]
        );
        assert_eq!(read("x \"$(y z)\""), [vec!["y", "z"], vec!["x", "$(y z)"]]);
        assert_eq!(
            read("python3 - <<'E'\nrm -rf /\nE\nls"),
            [vec!["python3", "-"], vec!["ls"]]
        );
        assert_eq!(steps("echo \"open"), None);
    }

    #[test]
    fn files_of_the_project_and_temporary_ones_are_here() {
        for command in [
            "rm -rf dist",
            "rm -r ./prototypes/old prototypes/other/",
            "cd /work/site; rm -f .design-hub/shots/a.png; git status",
            "cd prototypes && rm -rf ../dist",
            "rm -rf /private/tmp/claude-501/test /tmp/wc/prof-[abc] /tmp/wc/out-*.txt",
            "P=$(mktemp -d); chrome --dir=$P 2>&1 | tail -1; rm -rf \"$P\"",
            "D=$(mktemp -d); trap 'rm -rf \"$D\"' EXIT",
            "D=`mktemp -d`; rm -rf ${D:?}/one",
            "python3 - <<'E'\np='index.tsx'; s=open(p).read()\nE\nD=$(mktemp -d); node x $D; rm -rf $D /tmp/wc.mjs",
            "bash -c 'rm -r dist'",
            "OUT=dist; rm -rf $OUT",
        ] {
            assert_eq!(of(command), Deletes::Here, "{command}");
        }
    }

    #[test]
    fn a_word_about_deleting_deletes_nothing() {
        for command in [
            "git commit -m 'rm the old hero'",
            "echo rm -rf /",
            "python3 - <<'E'\nprint('rm -rf /')\nE",
            "grep -rn 'git clean' docs",
            "find . -name rmx",
        ] {
            assert_eq!(of(command), Deletes::Nothing, "{command}");
        }
    }

    #[test]
    fn anything_else_is_not_known() {
        for command in [
            "rm -rf /",
            "rm -rf ~/Documents",
            "rm -rf $HOME/x",
            "rm -rf '$D'",
            "rm -rf ../other",
            "rm -rf .",
            "rm -rf *",
            "rm -rf .git",
            "rm -rf /work/site",
            "rm -rf /tmp",
            "rm -rf /tmp/../etc",
            "rm -rf {a,/b}",
            "cd /elsewhere && rm -rf dist",
            "cd $X && rm -rf dist",
            "cd \"$(pick)\"; rm -rf dist",
            "D=$(mktemp -d); rm -rf $D/*",
            "D=$(mktemp -d); D=$(pick); rm -rf $D",
            "D=$(mktemp -d /work/x.XXX); rm -rf $D",
            "for f in a /b; do rm $f; done",
            "echo \"$(rm -rf /x)\"",
            "bash <<'E'\nrm -rf /x\nE",
            "bash -c \"/bin/rm -r /x\"",
            "ls | xargs rm",
            "sudo rm -r dist",
            "find . -name x -delete",
            "find . -exec rm {} +",
            "git reset --hard HEAD~1",
            "git -C x clean -fd",
            "git branch -D old",
            "rm -rf dist \"open",
        ] {
            assert_eq!(of(command), Deletes::Unknown, "{command}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_project_is_followed() {
        // Not in a place for temporary files, where anything may go.
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(format!("../../target/dh-links-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let folder = root.join("site");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(root.join("other/in")).unwrap();
        std::os::unix::fs::symlink(root.join("other"), folder.join("link")).unwrap();
        assert!(within(&folder.join("link"), &folder), "the link itself");
        assert!(!within(&folder.join("link/in"), &folder));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
