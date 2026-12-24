//! Find in files.
use crate::{AssetType, Project, ProjectError, Result, SearchHit, SearchOptions};
use rayon::prelude::*;
use regex::RegexBuilder;

const MAX_FILE: u64 = 4 * 1024 * 1024;
const MAX_PREVIEW: usize = 400;

pub fn search(project: &Project, query: &str, o: &SearchOptions) -> Result<Vec<SearchHit>> {
    if query.is_empty() || o.max_results == 0 {
        return Ok(vec![]);
    }
    let mut pattern = if o.regex { query.to_string() } else { regex::escape(query) };
    if o.whole_word {
        pattern = format!(r"\b{{start-half}}(?:{pattern})\b{{end-half}}");
    }
    let re = RegexBuilder::new(&pattern)
        .case_insensitive(!o.case_sensitive)
        .build()
        .map_err(|e| ProjectError::InvalidInput(format!("invalid search pattern: {e}")))?;
    let files: Vec<_> = project.list()?.into_iter().filter(|f| is_text(f.asset_type) && f.size <= MAX_FILE).collect();
    let mut hits: Vec<SearchHit> = files
        .par_iter()
        .flat_map_iter(|f| {
            let mut hits = Vec::new();
            // A file removed or locked mid-search is simply not searched.
            let text = project.read_text(&f.path).map(|(t, _)| t).unwrap_or_default();
            'file: for (i, line) in text.lines().enumerate() {
                for m in re.find_iter(line).filter(|m| !m.is_empty()) {
                    hits.push(SearchHit {
                        path: f.path.clone(),
                        line: i as u32 + 1,
                        column: utf16(&line[..m.start()]) + 1,
                        length: utf16(m.as_str()),
                        preview: line.chars().take(MAX_PREVIEW).collect(),
                    });
                    if hits.len() >= o.max_results {
                        break 'file;
                    }
                }
            }
            hits
        })
        .collect();
    hits.truncate(o.max_results);
    Ok(hits)
}

fn utf16(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

fn is_text(t: AssetType) -> bool {
    use AssetType::*;
    matches!(t, Script | Shader | Material | Prefab | Scene | ProcTexture | Json | Text)
}
