//! Installation guidée des serveurs de langage : catalogue fixe (l'interface ne transmet que
//! le nom du serveur, jamais une commande) et recherche des exécutables dans les dossiers où
//! les gestionnaires de paquets les déposent, souvent absents du PATH d'une application
//! graphique (`~/.cargo/bin`, `~/go/bin`, dossier global de npm).

use std::path::PathBuf;

use crate::which;

/// Commande d'installation d'un serveur du catalogue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallPlan {
    /// Programme à lancer (cherché comme les serveurs).
    pub program: &'static str,
    pub args: &'static [&'static str],
    /// Ce qu'il faut installer quand `program` est introuvable.
    pub requires: &'static str,
}

const NPM: &str = "Node.js (https://nodejs.org)";

/// Plan d'installation du serveur `name` (noms du catalogue de l'interface), ou `None` quand
/// l'installation n'est pas automatisable (clangd : paquet du système).
pub fn plan(name: &str) -> Option<InstallPlan> {
    let npm = |args: &'static [&'static str]| InstallPlan {
        program: "npm",
        args,
        requires: NPM,
    };
    Some(match name {
        "TypeScript" => npm(&["install", "-g", "typescript-language-server", "typescript"]),
        "Pyright" => npm(&["install", "-g", "pyright"]),
        "Intelephense" => npm(&["install", "-g", "intelephense"]),
        "CSS" | "HTML" | "JSON" => npm(&["install", "-g", "vscode-langservers-extracted"]),
        "YAML" => npm(&["install", "-g", "yaml-language-server"]),
        "Bash" => npm(&["install", "-g", "bash-language-server"]),
        "Dockerfile" => npm(&["install", "-g", "dockerfile-language-server-nodejs"]),
        "Svelte" => npm(&["install", "-g", "svelte-language-server"]),
        "C#" => csharp_plan(dotnet_sdk_major()),
        "Ruby LSP" => InstallPlan {
            program: "gem",
            args: &["install", "ruby-lsp"],
            requires: "Ruby (https://www.ruby-lang.org)",
        },
        "rust-analyzer" => InstallPlan {
            program: "rustup",
            args: &["component", "add", "rust-analyzer"],
            requires: "Rust (https://rustup.rs)",
        },
        "TOML" => InstallPlan {
            program: "cargo",
            args: &["install", "taplo-cli", "--locked", "--features", "lsp"],
            requires: "Rust (https://rustup.rs)",
        },
        "gopls" => InstallPlan {
            program: "go",
            args: &["install", "golang.org/x/tools/gopls@latest"],
            requires: "Go (https://go.dev/dl)",
        },
        _ => return None,
    })
}

/// csharp-ls suit la dernière version de .NET (0.29 et plus demandent .NET 11) : avec un SDK
/// plus ancien, la dernière version qui tourne sur .NET 10 (LTS).
pub fn csharp_plan(sdk_major: Option<u32>) -> InstallPlan {
    let args: &'static [&'static str] = match sdk_major {
        Some(m) if m < 11 => &[
            "tool",
            "install",
            "--global",
            "csharp-ls",
            "--version",
            "0.28.0",
        ],
        _ => &["tool", "install", "--global", "csharp-ls"],
    };
    InstallPlan {
        program: "dotnet",
        args,
        requires: "le SDK .NET 10 ou plus récent (https://dot.net)",
    }
}

/// Version majeure la plus récente des SDK de `dotnet --list-sdks` (`10.0.405 [C:\…]`).
pub fn parse_sdk_major(list: &str) -> Option<u32> {
    list.lines()
        .filter_map(|l| l.split('.').next()?.trim().parse::<u32>().ok())
        .max()
}

fn dotnet_sdk_major() -> Option<u32> {
    let dotnet = find_tool("dotnet")?;
    let mut cmd = std::process::Command::new(dotnet);
    cmd.arg("--list-sdks");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    parse_sdk_major(&String::from_utf8_lossy(&out.stdout))
}

impl InstallPlan {
    /// Commande telle qu'on l'affiche à l'utilisateur.
    pub fn display(&self) -> String {
        std::iter::once(self.program)
            .chain(self.args.iter().copied())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Dossiers d'outils à essayer après le PATH.
pub fn tool_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(cargo) = std::env::var_os("CARGO_HOME") {
        dirs.push(PathBuf::from(cargo).join("bin"));
    }
    if let Some(gopath) = std::env::var_os("GOPATH") {
        dirs.extend(std::env::split_paths(&gopath).map(|p| p.join("bin")));
    }
    if let Some(h) = home() {
        dirs.push(h.join(".cargo").join("bin"));
        dirs.push(h.join("go").join("bin"));
        // Outils globaux .NET (`dotnet tool install --global`).
        dirs.push(h.join(".dotnet").join("tools"));
        if !cfg!(windows) {
            dirs.push(h.join(".local").join("bin"));
            dirs.push(h.join(".npm-global").join("bin"));
        }
    }
    if cfg!(windows) {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            let pf = PathBuf::from(pf);
            dirs.push(pf.join("nodejs"));
            dirs.push(pf.join("Go").join("bin"));
            dirs.push(pf.join("LLVM").join("bin"));
        }
    } else {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/local/go/bin"));
    }
    dirs
}

/// Comme [`which`], puis dans [`tool_dirs`].
pub fn find_tool(name: &str) -> Option<PathBuf> {
    which(name).or_else(|| crate::which_in(name, tool_dirs()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_covers_automatable_servers() {
        assert_eq!(plan("Pyright").unwrap().display(), "npm install -g pyright");
        assert_eq!(plan("JSON").unwrap(), plan("CSS").unwrap());
        assert_eq!(plan("rust-analyzer").unwrap().program, "rustup");
        assert!(plan("clangd").is_none());
        assert_eq!(plan("C#").unwrap().program, "dotnet");
        assert_eq!(
            csharp_plan(Some(10)).display(),
            "dotnet tool install --global csharp-ls --version 0.28.0"
        );
        assert_eq!(
            csharp_plan(Some(11)).display(),
            "dotnet tool install --global csharp-ls"
        );
        assert_eq!(
            csharp_plan(None).display(),
            "dotnet tool install --global csharp-ls"
        );
        assert_eq!(
            parse_sdk_major("8.0.404 [C:\\dotnet\\sdk]\n10.0.405 [C:\\dotnet\\sdk]\n"),
            Some(10)
        );
        assert_eq!(parse_sdk_major(""), None);
        assert_eq!(
            plan("TOML").unwrap().display(),
            "cargo install taplo-cli --locked --features lsp"
        );
        // SQL : binaire téléchargé par Atlas (module sqls), pas de commande d'installation.
        assert!(plan("SQL").is_none());
        assert!(plan("Dart").is_none() && plan("Lua").is_none());
        // Un nom inconnu (ou une commande glissée à la place d'un nom) ne donne rien.
        assert!(plan("npm install -g evil").is_none());
    }

    #[test]
    fn finds_tools_outside_path() {
        let dir = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) {
            "outil-atlas.exe"
        } else {
            "outil-atlas"
        };
        std::fs::write(dir.path().join(name), "").unwrap();
        assert!(crate::which_in("outil-atlas", vec![dir.path().to_path_buf()]).is_some());
        assert!(crate::which_in("absent-atlas", vec![dir.path().to_path_buf()]).is_none());
    }
}
