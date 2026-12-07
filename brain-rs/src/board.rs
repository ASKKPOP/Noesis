//! The shared board of one Nous's team (D-MIND-14): 1 lead + up to 4 helpers, five areas — Announce, Assign,
//! Notes, Subtasks, Landed. Pure: the rules and the entries. Keeping it on disk and the tools that reach it are
//! `server/src/board.rs`.
//!
//! Spec: docs/superpowers/specs/2026-12-02-nous-helpers-board-design.md. Properties P-BOARD-01…05.

pub const TEXT_MAX: usize = 2000;
pub const VIEW_MAX: usize = 6000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Area {
    Announce,
    Assign,
    Notes,
    Subtasks,
    Landed,
}

impl Area {
    pub const ALL: [Area; 5] = [Area::Announce, Area::Assign, Area::Notes, Area::Subtasks, Area::Landed];

    pub fn as_str(self) -> &'static str {
        match self {
            Area::Announce => "announce",
            Area::Assign => "assign",
            Area::Notes => "notes",
            Area::Subtasks => "subtasks",
            Area::Landed => "landed",
        }
    }

    pub fn parse(s: &str) -> Option<Area> {
        Area::ALL.into_iter().find(|a| a.as_str() == s)
    }
}

/// Who acts: the lead (the Nous itself) or one of its helpers, by name.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Member {
    Lead,
    Helper(String),
}

impl Member {
    pub fn label(&self) -> String {
        match self {
            Member::Lead => "lead".into(),
            Member::Helper(n) => format!("helper:{n}"),
        }
    }

    pub fn parse(s: &str) -> Option<Member> {
        if s == "lead" {
            return Some(Member::Lead);
        }
        s.strip_prefix("helper:").filter(|n| !n.is_empty()).map(|n| Member::Helper(n.to_string()))
    }
}

/// What an entry records, beyond its text.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Announce,
    Assign { helper: String },
    Note,
    Subtask,
    Take { subtask: u64 },
    Finish { subtask: u64 },
    Land { subtask: u64, passed: bool },
}

impl Kind {
    pub fn area(&self) -> Area {
        match self {
            Kind::Announce => Area::Announce,
            Kind::Assign { .. } => Area::Assign,
            Kind::Note => Area::Notes,
            Kind::Subtask | Kind::Take { .. } | Kind::Finish { .. } => Area::Subtasks,
            Kind::Land { .. } => Area::Landed,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// 1, 2, 3 … in the order written (P-BOARD-04).
    pub seq: u64,
    pub by: Member,
    pub kind: Kind,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Board {
    /// Helpers on this team (from `agents/*.md`).
    helpers: Vec<String>,
    entries: Vec<Entry>,
}

/// Why an operation was refused.
pub type Refusal = &'static str;

fn chars(s: &str) -> usize {
    s.chars().count()
}

impl Board {
    pub fn new(helpers: Vec<String>) -> Board {
        Board { helpers, entries: Vec::new() }
    }

    pub fn helpers(&self) -> &[String] {
        &self.helpers
    }

    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    fn known(&self, m: &Member) -> bool {
        match m {
            Member::Lead => true,
            Member::Helper(n) => self.helpers.contains(n),
        }
    }

    /// The helper who took subtask `id`, if any (P-BOARD-02: the first one, forever).
    pub fn owner(&self, id: u64) -> Option<&str> {
        self.entries.iter().find_map(|e| match (&e.kind, &e.by) {
            (Kind::Take { subtask }, Member::Helper(n)) if *subtask == id => Some(n.as_str()),
            _ => None,
        })
    }

    fn is_subtask(&self, id: u64) -> bool {
        self.entries.iter().any(|e| e.seq == id && e.kind == Kind::Subtask)
    }

    fn finished(&self, id: u64) -> bool {
        self.entries.iter().any(|e| e.kind == Kind::Finish { subtask: id })
    }

    fn landed(&self, id: u64) -> bool {
        self.entries.iter().any(|e| matches!(e.kind, Kind::Land { subtask, .. } if subtask == id))
    }

    /// May `by` write this entry now? (P-BOARD-01, -02, -03, -05)
    pub fn check(&self, by: &Member, kind: &Kind, text: &str) -> Result<(), Refusal> {
        if !self.known(by) {
            return Err("not a member of this team");
        }
        let n = chars(text);
        let needs_text = !matches!(kind, Kind::Take { .. });
        if needs_text && (n == 0 || n > TEXT_MAX) {
            return Err("the text must be 1 to 2,000 characters");
        }
        match (kind, by) {
            (Kind::Announce, Member::Lead) => Ok(()),
            (Kind::Announce, Member::Helper(h)) => {
                let posted = self.entries.iter().any(|e| e.kind == Kind::Announce && e.by == Member::Helper(h.clone()));
                if posted { Err("a helper posts on Announce once") } else { Ok(()) }
            }
            (Kind::Assign { helper }, Member::Lead) => {
                if self.helpers.contains(helper) { Ok(()) } else { Err("no helper by that name") }
            }
            (Kind::Assign { .. }, Member::Helper(_)) => Err("only the lead assigns work"),
            (Kind::Note, _) | (Kind::Subtask, _) => Ok(()),
            (Kind::Take { subtask }, Member::Helper(_)) => {
                if !self.is_subtask(*subtask) {
                    Err("no such subtask")
                } else if self.owner(*subtask).is_some() {
                    Err("another helper already took this subtask")
                } else {
                    Ok(())
                }
            }
            (Kind::Take { .. }, Member::Lead) => Err("helpers take subtasks; the lead assigns"),
            (Kind::Finish { subtask }, Member::Helper(h)) => {
                if self.owner(*subtask) != Some(h.as_str()) {
                    Err("only the helper who took a subtask finishes it")
                } else if self.finished(*subtask) {
                    Err("this subtask is already finished")
                } else {
                    Ok(())
                }
            }
            (Kind::Finish { .. }, Member::Lead) => Err("only the helper who took a subtask finishes it"),
            (Kind::Land { subtask, .. }, Member::Helper(h)) => {
                if self.owner(*subtask) != Some(h.as_str()) {
                    Err("only the helper who took a subtask lands it")
                } else if !self.finished(*subtask) {
                    Err("finish the subtask before it lands")
                } else if self.landed(*subtask) {
                    Err("this subtask has already landed")
                } else {
                    Ok(())
                }
            }
            (Kind::Land { .. }, Member::Lead) => Err("only the helper who took a subtask lands it"),
        }
    }

    /// Write an entry if the rules allow it; the new entry, or why not. Nothing is ever changed or removed.
    pub fn write(&mut self, by: Member, kind: Kind, text: &str) -> Result<&Entry, Refusal> {
        self.check(&by, &kind, text)?;
        let seq = self.entries.last().map_or(1, |e| e.seq + 1);
        self.entries.push(Entry { seq, by, kind, text: text.to_string() });
        Ok(self.entries.last().unwrap())
    }

    /// Rebuild a board from saved entries, refusing any that the rules would not have accepted in order
    /// (P-BOARD-04: a reloaded board equals the one saved).
    pub fn replay(helpers: Vec<String>, entries: &[Entry]) -> Result<Board, (u64, Refusal)> {
        let mut b = Board::new(helpers);
        for e in entries {
            if e.seq != b.entries.last().map_or(1, |l| l.seq + 1) {
                return Err((e.seq, "entries out of order"));
            }
            b.write(e.by.clone(), e.kind.clone(), &e.text).map_err(|r| (e.seq, r))?;
        }
        Ok(b)
    }

    /// A saved board under the team as it is now (P-HELPERS-07): the history is checked against everyone who wrote
    /// it or was assigned work in it, so a helper the owner removed or renamed keeps its entries; new writes are
    /// checked against `helpers` alone. A name in the history that is not a helper name refuses the whole board.
    pub fn reload(helpers: Vec<String>, entries: &[Entry]) -> Result<Board, (u64, Refusal)> {
        let mut members = helpers.clone();
        for e in entries {
            let named = [
                match &e.by {
                    Member::Helper(n) => Some(n),
                    Member::Lead => None,
                },
                match &e.kind {
                    Kind::Assign { helper } => Some(helper),
                    _ => None,
                },
            ];
            for n in named.into_iter().flatten() {
                if !crate::agents::valid_name(n) {
                    return Err((e.seq, "not a helper name"));
                }
                if !members.contains(n) {
                    members.push(n.clone());
                }
            }
        }
        let mut board = Board::replay(members, entries)?;
        board.helpers = helpers;
        Ok(board)
    }

    pub fn view(&self, area: Area) -> impl Iterator<Item = &Entry> {
        self.entries.iter().filter(move |e| e.kind.area() == area)
    }

    /// The board as it goes into a member's prompt: all areas, oldest first, the oldest dropped (with a mark)
    /// to stay within 6,000 characters.
    pub fn render(&self) -> String {
        let line = |e: &Entry| {
            let what = match &e.kind {
                Kind::Announce => "announce".to_string(),
                Kind::Assign { helper } => format!("assign → {helper}"),
                Kind::Note => "note".into(),
                Kind::Subtask => format!("subtask #{}", e.seq),
                Kind::Take { subtask } => format!("took #{subtask}"),
                Kind::Finish { subtask } => format!("finished #{subtask}"),
                Kind::Land { subtask, passed } => format!("landed #{subtask} ({})", if *passed { "passed" } else { "failed" }),
            };
            format!("[{}] {} {}: {}", e.seq, e.by.label(), what, e.text)
        };
        let lines: Vec<String> = self.entries.iter().map(line).collect();
        // The longest run of newest lines within VIEW_MAX, one pass from the newest (a long board stays linear).
        let (mut total, mut keep) = (0, lines.len());
        for (i, l) in lines.iter().enumerate().rev() {
            let n = chars(l) + 1;
            if total + n > VIEW_MAX {
                break;
            }
            total += n;
            keep = i;
        }
        let mut out = String::from("## Team board\n");
        if keep > 0 {
            out += &format!("[… {keep} older entries not shown]\n");
        }
        out += &lines[keep..].join("\n");
        out
    }
}
