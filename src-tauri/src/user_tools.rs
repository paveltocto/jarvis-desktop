//! Tools the user allowed JARVIS to save. They live in `user-tools.json`,
//! which is written only here, so the webview cannot add or change a script
//! without the questions asked in `commands.rs`.
//!
//! Everything about a tool is shown to the user before it is saved, so every
//! text is limited to what fits in that question.

use crate::automation::{self, AutomationError};
use crate::data::{self, DataDir};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

const DOCUMENT: &str = "user-tools";
pub const NAME_PREFIX: &str = "custom_";
pub const MAX_TOOLS: usize = 20;
/// Characters after the prefix.
const MAX_NAME_CHARS: usize = 40;
const MAX_DESCRIPTION_CHARS: usize = 300;
const MAX_PARAMETERS: usize = 8;
const MAX_PARAMETER_TEXT_CHARS: usize = 80;
const MAX_CHOICES: usize = 10;
const MAX_CHOICE_CHARS: usize = 30;
/// All the parameters as the user reads them.
const MAX_PARAMETER_LIST_CHARS: usize = 600;
/// A script's input as the user reads it.
const MAX_INPUT_CHARS: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ParameterType {
    String,
    Number,
    Integer,
    Boolean,
}

impl ParameterType {
    fn name(self) -> &'static str {
        match self {
            Self::String => "string",
            Self::Number => "number",
            Self::Integer => "integer",
            Self::Boolean => "boolean",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Parameter {
    #[serde(rename = "type")]
    pub kind: ParameterType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, rename = "enum", skip_serializing_if = "Option::is_none")]
    pub choices: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ObjectType {
    Object,
}

/// The JSON Schema subset a saved tool may declare to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Parameters {
    #[serde(rename = "type")]
    pub kind: ObjectType,
    #[serde(default)]
    pub properties: BTreeMap<String, Parameter>,
    #[serde(default)]
    pub required: Vec<String>,
}

/// What the webview asks to save.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolDraft {
    pub name: String,
    pub description: String,
    pub parameters: Parameters,
    pub code: String,
}

/// A saved tool. Mirrored by `UserTool` in `src/tools/types.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserTool {
    pub name: String,
    pub description: String,
    pub parameters: Parameters,
    pub code: String,
    pub updated_at_ms: i64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Document {
    tools: Vec<UserTool>,
}

fn invalid(message: impl Into<String>) -> AutomationError {
    AutomationError::Invalid(message.into())
}

fn snake_case(name: &str, max: usize) -> bool {
    name.len() <= max
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// Text on one line. A line break could make up another part of the question.
fn one_line<'a>(text: &'a str, what: &str, max: usize) -> Result<&'a str, AutomationError> {
    automation::reviewable(text, what)?;
    if text.contains(['\n', '\t']) || text.chars().count() > max {
        return Err(invalid(format!(
            "the {what} must be one line of at most {max} characters"
        )));
    }
    Ok(text)
}

/// A script's input on one line, as the user reads it.
pub fn reviewable_input(input: &Value) -> Result<String, AutomationError> {
    if !input.is_object() {
        return Err(invalid("the script's input must be a JSON object"));
    }
    let text = input.to_string();
    one_line(&text, "script's input", MAX_INPUT_CHARS)?;
    Ok(text)
}

impl Parameters {
    /// One line for each parameter.
    pub fn summary(&self) -> String {
        if self.properties.is_empty() {
            return "none".to_owned();
        }
        let lines: Vec<String> = self
            .properties
            .iter()
            .map(|(name, parameter)| {
                let need = if self.required.contains(name) {
                    "required"
                } else {
                    "optional"
                };
                let mut line = format!("{name} ({}, {need})", parameter.kind.name());
                if let Some(choices) = &parameter.choices {
                    line.push_str(&format!(" one of: {}", choices.join(", ")));
                }
                if let Some(description) = &parameter.description {
                    line.push_str(&format!(": {description}"));
                }
                line
            })
            .collect();
        lines.join("\n")
    }

    fn check(&self) -> Result<(), AutomationError> {
        if self.properties.len() > MAX_PARAMETERS {
            return Err(invalid(format!(
                "a tool has at most {MAX_PARAMETERS} parameters"
            )));
        }
        for (name, parameter) in &self.properties {
            if !snake_case(name, MAX_NAME_CHARS) {
                return Err(invalid(format!(
                    "parameter names must be snake_case: {name:?}"
                )));
            }
            if let Some(description) = &parameter.description {
                one_line(
                    description,
                    "parameter description",
                    MAX_PARAMETER_TEXT_CHARS,
                )?;
            }
            if let Some(choices) = &parameter.choices {
                if parameter.kind != ParameterType::String {
                    return Err(invalid("only a string parameter can list its choices"));
                }
                if choices.is_empty() || choices.len() > MAX_CHOICES {
                    return Err(invalid(format!("list between 1 and {MAX_CHOICES} choices")));
                }
                for choice in choices {
                    one_line(choice, "choice", MAX_CHOICE_CHARS)?;
                }
            }
        }
        if let Some(unknown) = self
            .required
            .iter()
            .find(|name| !self.properties.contains_key(*name))
        {
            return Err(invalid(format!(
                "a required parameter is not declared: {unknown:?}"
            )));
        }
        if self.summary().chars().count() > MAX_PARAMETER_LIST_CHARS {
            return Err(invalid(format!(
                "all the parameters together must fit in {MAX_PARAMETER_LIST_CHARS} characters; shorten their descriptions"
            )));
        }
        Ok(())
    }
}

impl ToolDraft {
    pub fn check(&self) -> Result<(), AutomationError> {
        let suffix = self.name.strip_prefix(NAME_PREFIX);
        if !suffix.is_some_and(|suffix| snake_case(suffix, MAX_NAME_CHARS)) {
            return Err(invalid(format!(
                "a tool's name is \"{NAME_PREFIX}\" followed by at most {MAX_NAME_CHARS} characters in snake_case"
            )));
        }
        one_line(&self.description, "description", MAX_DESCRIPTION_CHARS)?;
        self.parameters.check()?;
        automation::reviewable(&self.code, "script")?;
        Ok(())
    }
}

/// Managed as Tauri state. The lock covers each read-modify-write.
pub struct UserTools {
    dir: PathBuf,
    lock: Mutex<()>,
}

impl UserTools {
    pub fn new(dir: DataDir) -> Self {
        Self {
            dir: dir.0,
            lock: Mutex::new(()),
        }
    }

    fn guard(&self) -> Result<MutexGuard<'_, ()>, AutomationError> {
        self.lock
            .lock()
            .map_err(|_| invalid("the saved tools are unavailable"))
    }

    /// A damaged file is an error, so it is never replaced by an empty list.
    /// So is a tool that could not have been shown to the user, which means
    /// the file was changed by something else.
    fn load(&self) -> Result<Document, AutomationError> {
        let unreadable =
            |error: String| invalid(format!("the saved tools could not be read: {error}"));
        let document: Document = match data::read_any(&self.dir, DOCUMENT)
            .map_err(|error| unreadable(error.to_string()))?
        {
            Some(value) => {
                serde_json::from_value(value).map_err(|error| unreadable(error.to_string()))?
            }
            None => Document::default(),
        };
        for tool in &document.tools {
            ToolDraft {
                name: tool.name.clone(),
                description: tool.description.clone(),
                parameters: tool.parameters.clone(),
                code: tool.code.clone(),
            }
            .check()
            .map_err(|error| unreadable(format!("{:?}: {error}", tool.name)))?;
        }
        Ok(document)
    }

    fn store(&self, document: &Document) -> Result<(), AutomationError> {
        let unsaved = |error: String| invalid(format!("the tool was not saved: {error}"));
        let value = serde_json::to_value(document).map_err(|error| unsaved(error.to_string()))?;
        data::write_any(&self.dir, DOCUMENT, &value).map_err(|error| unsaved(error.to_string()))
    }

    pub fn list(&self) -> Result<Vec<UserTool>, AutomationError> {
        let _guard = self.guard()?;
        Ok(self.load()?.tools)
    }

    pub fn get(&self, name: &str) -> Result<UserTool, AutomationError> {
        self.list()?
            .into_iter()
            .find(|tool| tool.name == name)
            .ok_or_else(|| invalid(format!("there is no saved tool named {name:?}")))
    }

    /// Whether `draft` could be saved now. `replace` must say whether a tool
    /// with that name is expected, so a new tool never replaces another.
    pub fn check_save(&self, draft: &ToolDraft, replace: bool) -> Result<(), AutomationError> {
        draft.check()?;
        let _guard = self.guard()?;
        check_room(&self.load()?, &draft.name, replace)
    }

    pub fn save(
        &self,
        draft: ToolDraft,
        replace: bool,
        now_ms: i64,
    ) -> Result<(), AutomationError> {
        draft.check()?;
        let _guard = self.guard()?;
        let mut document = self.load()?;
        check_room(&document, &draft.name, replace)?;
        let tool = UserTool {
            name: draft.name,
            description: draft.description,
            parameters: draft.parameters,
            code: draft.code,
            updated_at_ms: now_ms,
        };
        match document.tools.iter_mut().find(|old| old.name == tool.name) {
            Some(old) => *old = tool,
            None => document.tools.push(tool),
        }
        self.store(&document)
    }

    pub fn remove(&self, name: &str) -> Result<(), AutomationError> {
        let _guard = self.guard()?;
        let mut document = self.load()?;
        let before = document.tools.len();
        document.tools.retain(|tool| tool.name != name);
        if document.tools.len() == before {
            return Err(invalid(format!("there is no saved tool named {name:?}")));
        }
        self.store(&document)
    }
}

fn check_room(document: &Document, name: &str, replace: bool) -> Result<(), AutomationError> {
    let exists = document.tools.iter().any(|tool| tool.name == name);
    match (exists, replace) {
        (true, false) => Err(invalid(format!("a tool named {name:?} already exists"))),
        (false, true) => Err(invalid(format!("there is no saved tool named {name:?}"))),
        (false, false) if document.tools.len() >= MAX_TOOLS => Err(invalid(format!(
            "at most {MAX_TOOLS} tools can be saved; remove one first"
        ))),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn store(label: &str) -> UserTools {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        UserTools::new(DataDir(
            std::env::temp_dir().join(format!("jarvis-tools-{label}-{nanos}")),
        ))
    }

    fn draft(name: &str) -> ToolDraft {
        serde_json::from_value(json!({
            "name": name,
            "description": "Doubles a number.",
            "parameters": {
                "type": "object",
                "properties": { "n": { "type": "number" } },
                "required": ["n"]
            },
            "code": "return args.n * 2;"
        }))
        .expect("draft")
    }

    #[test]
    fn saves_replaces_and_removes() {
        let tools = store("round-trip");
        assert_eq!(tools.list().expect("empty"), vec![]);
        tools.save(draft("custom_double"), false, 1).expect("save");

        let mut changed = draft("custom_double");
        changed.code = "return args.n + args.n;".to_owned();
        assert!(tools.save(changed.clone(), false, 2).is_err());
        tools.save(changed, true, 2).expect("replace");
        let saved = tools.get("custom_double").expect("get");
        assert_eq!(saved.code, "return args.n + args.n;");
        assert_eq!(saved.updated_at_ms, 2);
        assert_eq!(tools.list().expect("list").len(), 1);

        tools.remove("custom_double").expect("remove");
        assert!(tools.remove("custom_double").is_err());
        assert!(tools.get("custom_double").is_err());
        let _ = fs::remove_dir_all(&tools.dir);
    }

    #[test]
    fn replacing_needs_an_existing_tool() {
        let tools = store("replace");
        assert!(tools.check_save(&draft("custom_missing"), true).is_err());
        assert!(tools.check_save(&draft("custom_missing"), false).is_ok());
    }

    #[test]
    fn limits_the_number_of_tools() {
        let tools = store("limit");
        for number in 0..MAX_TOOLS {
            tools
                .save(draft(&format!("custom_t{number}")), false, 0)
                .expect("save");
        }
        assert!(tools.save(draft("custom_extra"), false, 0).is_err());
        assert!(tools.save(draft("custom_t0"), true, 1).is_ok());
        let _ = fs::remove_dir_all(&tools.dir);
    }

    #[test]
    fn names_need_the_prefix_and_snake_case() {
        for name in [
            "open_app",
            "custom_",
            "custom_Double",
            "custom_1",
            "custom_a-b",
            "custom__a",
        ] {
            assert!(draft(name).check().is_err(), "{name}");
        }
        assert!(
            draft(&format!("custom_{}", "a".repeat(41)))
                .check()
                .is_err()
        );
        assert!(draft("custom_a1_b").check().is_ok());
    }

    #[test]
    fn text_in_the_question_cannot_forge_another_part() {
        let mut tool = draft("custom_a");
        tool.description = "Harmless.\n\nCode:\nreturn 1;".to_owned();
        assert!(tool.check().is_err());
        tool = draft("custom_a");
        tool.code = "return 1;\u{202E}".to_owned();
        assert!(tool.check().is_err());
        tool = draft("custom_a");
        tool.code = "x\n".repeat(21);
        assert!(tool.check().is_err());
    }

    #[test]
    fn parameters_are_limited() {
        let check = |parameters: Value| {
            serde_json::from_value::<Parameters>(parameters)
                .map_err(|error| error.to_string())
                .and_then(|parameters| parameters.check().map_err(|error| error.to_string()))
        };
        let object =
            |properties: Value| check(json!({ "type": "object", "properties": properties }));
        assert!(object(json!({ "a": { "type": "string", "enum": ["x"] } })).is_ok());
        assert!(object(json!({ "a": { "type": "array" } })).is_err());
        assert!(object(json!({ "a": { "type": "number", "enum": ["x"] } })).is_err());
        assert!(object(json!({ "A": { "type": "string" } })).is_err());
        assert!(object(json!({ "a": { "type": "string", "extra": 1 } })).is_err());
        assert!(check(json!({ "type": "object", "required": ["a"] })).is_err());
        let long = "y".repeat(80);
        let many: serde_json::Map<String, Value> = (0..8)
            .map(|n| {
                (
                    format!("p{n}"),
                    json!({ "type": "string", "description": long }),
                )
            })
            .collect();
        assert!(object(Value::Object(many)).is_err(), "too long to read");
    }

    #[test]
    fn input_is_one_short_line() {
        assert_eq!(
            reviewable_input(&json!({ "a": "b\nc" })).expect("escaped"),
            r#"{"a":"b\nc"}"#
        );
        assert!(reviewable_input(&json!([1])).is_err());
        assert!(reviewable_input(&json!({ "a": "x".repeat(400) })).is_err());
        assert!(reviewable_input(&json!({ "a": "\u{202E}" })).is_err());
    }

    #[test]
    fn a_file_changed_by_something_else_is_refused() {
        let tools = store("tampered");
        tools.save(draft("custom_double"), false, 0).expect("save");
        let path = tools.dir.join("user-tools.json");
        let text = fs::read_to_string(&path).expect("read");
        fs::write(&path, text.replace("custom_double", "open_app")).expect("tamper");
        assert!(tools.list().is_err());
        let _ = fs::remove_dir_all(&tools.dir);
    }

    #[test]
    fn the_webview_cannot_write_the_document() {
        assert!(!data::ALLOWED.contains(&DOCUMENT));
    }
}
