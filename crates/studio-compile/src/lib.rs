//! Pure compilers: scripts -> ES modules, `*.pbr.glsl` -> CompiledShader JSON. No file I/O.
mod nesting;
mod script;
mod shader;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity { Error, Warning, Info }

/// Positions are 1-based.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub path: String, pub line: u32, pub column: u32,
    #[serde(skip_serializing_if = "Option::is_none")] pub end_line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")] pub end_column: Option<u32>,
    pub severity: Severity, pub message: String, pub source: String,
}

#[derive(Debug, Clone, Default)]
pub struct CompiledScript {
    pub code: String,
    /// Project paths of relative imports, resolved.
    pub imports: Vec<String>,
    /// Names read from the Babylon namespace. `None` = whole namespace needed (`import * as`, legacy).
    pub babylon_names: Option<Vec<String>>,
}
#[derive(Debug, Clone, Copy, Default)]
pub struct ScriptOptions { pub minify: bool, pub source_map: bool }

/// `exists` answers whether a project path is a file (used to resolve `./util`). Err holds at least one error.
pub fn compile_script(path: &str, source: &str, exists: &dyn Fn(&str) -> bool, options: ScriptOptions) -> Result<CompiledScript, Vec<Diagnostic>> {
    script::compile_script(path, source, exists, options)
}
/// ScriptInfo from types.ts.
pub fn script_info(path: &str, source: &str) -> Result<serde_json::Value, Vec<Diagnostic>> { script::script_info(path, source) }
/// CompiledShader from types.ts, plus diagnostics (which may be warnings only).
pub fn compile_shader(path: &str, source: &str) -> (Option<serde_json::Value>, Vec<Diagnostic>) { shader::compile(path, source) }
