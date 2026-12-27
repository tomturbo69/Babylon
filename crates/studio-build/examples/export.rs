//! `export <web|desktop|server> <project> <out dir> <dist-player> <studio-player exe>`: builds a project without the editor.
//! A missing project folder is created from the starter first.
use std::path::PathBuf;
use studio_build::{build, BuildEvent, BuildOptions, Target, Toolchain};
use studio_project::Project;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<PathBuf> = std::env::args_os().skip(1).map(Into::into).collect();
    let [target, root, out_dir, web_player, player_exe] = args.as_slice() else { return Err("usage: export <web|desktop|server> <project> <out dir> <dist-player> <studio-player exe>".into()) };
    let target = match target.to_str() { Some("web") => Target::Web, Some("desktop") => Target::Desktop, Some("server") => Target::Server, _ => return Err("target must be web, desktop or server".into()) };
    let types = web_player.join("types");
    let project = if root.exists() { Project::open(root, &types)? } else {
        let (Some(parent), Some(name)) = (root.parent(), root.file_name().and_then(|n| n.to_str())) else { return Err("invalid project path".into()) };
        Project::create(parent, name, &types)?
    };
    let tools = Toolchain { web_player: web_player.clone(), player_exe: player_exe.clone() };
    let options = BuildOptions { target, out_dir: out_dir.clone(), compress: true, minify: true };
    let result = build(&project, &tools, &options, &|event| if let BuildEvent::Step { message, progress } = event { eprintln!("{:3.0}% {message}", progress * 100.0) })?;
    println!("{}", serde_json::to_string_pretty(&result)?);
    if result.ok { Ok(()) } else { Err("build failed".into()) }
}
