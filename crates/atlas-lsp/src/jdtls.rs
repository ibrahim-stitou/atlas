//! Eclipse JDT LS, le serveur de langage Java : téléchargé par Atlas (version figée, empreinte
//! SHA-256 vérifiée) dans son dossier de données, puis lancé avec le Java de la machine.
//!
//! Pas de script `jdtls` à installer : il demande Python et un dossier de travail par projet,
//! qu'Atlas choisit lui-même (`-data`, un dossier par projet ouvert).

use std::path::{Path, PathBuf};
use std::process::Command;

use sha2::{Digest, Sha256};

/// Version installée par Atlas : la dernière qui tourne avec Java 21 (à partir de 1.62, la
/// plateforme Eclipse exige Java 25). Elle analyse les projets jusqu'à Java 25.
pub const VERSION: &str = "1.61.0";
const BUILD: &str = "202609031315";
/// Empreinte publiée par Eclipse à côté de l'archive (`.sha256`).
const SHA256: &str = "338e7e73d61836651ba2453919a0d34fa763eb4e7c03342092309bffb8934c64";
/// Taille approximative affichée avant le téléchargement.
pub const SIZE_MB: u32 = 50;
/// Version minimale de Java pour faire tourner le serveur (pas pour les projets, qui peuvent viser Java 8).
pub const MIN_JAVA: u32 = 21;

pub fn url() -> String {
    format!(
        "https://download.eclipse.org/jdtls/milestones/{VERSION}/jdt-language-server-{VERSION}-{BUILD}.tar.gz"
    )
}

/// Dossier d'installation de la version courante dans `base`.
pub fn home(base: &Path) -> PathBuf {
    base.join(format!("jdtls-{VERSION}"))
}

/// Installation utilisable : `JDTLS_HOME` si défini, sinon celle d'Atlas.
pub fn installed(base: &Path) -> Option<PathBuf> {
    let custom = std::env::var_os("JDTLS_HOME").map(PathBuf::from);
    custom
        .into_iter()
        .chain([home(base)])
        .find(|h| launcher(h).is_some())
}

/// `plugins/org.eclipse.equinox.launcher_<version>.jar` (pas les variantes propres à un système).
pub fn launcher(home: &Path) -> Option<PathBuf> {
    let mut jars: Vec<PathBuf> = std::fs::read_dir(home.join("plugins"))
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            name.starts_with("org.eclipse.equinox.launcher_") && name.ends_with(".jar")
        })
        .collect();
    jars.sort();
    jars.pop()
}

/// Dossier de configuration du serveur pour ce système.
pub fn config_dir(home: &Path) -> PathBuf {
    let os = if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    };
    let arm = cfg!(target_arch = "aarch64") && !cfg!(windows);
    let arm_dir = home.join(format!("config_{os}_arm"));
    if arm && arm_dir.is_dir() {
        arm_dir
    } else {
        home.join(format!("config_{os}"))
    }
}

/// Dossier de travail du serveur pour le projet `root` : index et métadonnées d'Eclipse, hors du projet.
pub fn data_dir(base: &Path, root: &Path) -> PathBuf {
    // Chemins insensibles à la casse sous Windows : « C:\Projets\API » et « c:\projets\api » sont un même projet.
    let fold = |s: String| if cfg!(windows) { s.to_lowercase() } else { s };
    let digest = Sha256::digest(fold(root.to_string_lossy().into_owned()).as_bytes());
    let short: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    let name = fold(
        root.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
    );
    base.join("jdtls-workspaces")
        .join(format!("{name}-{short}"))
}

/// Arguments de `java` pour lancer le serveur.
pub fn args(
    home: &Path,
    launcher: &Path,
    data: &Path,
    lombok: Option<&Path>,
    max_heap: &str,
) -> Vec<String> {
    let mut a = vec![
        "-Declipse.application=org.eclipse.jdt.ls.core.id1".into(),
        "-Dosgi.bundles.defaultStartLevel=4".into(),
        "-Declipse.product=org.eclipse.jdt.ls.core.product".into(),
        "-Dosgi.checkConfiguration=true".into(),
        "-Dlog.level=ERROR".into(),
        // .project, .classpath et .settings dans le dossier de données plutôt qu'à la racine du projet
        // (comme vscode-java) : rien d'Eclipse n'apparaît dans le dépôt de l'utilisateur.
        "-Djava.import.generatesMetadataFilesAtProjectRoot=false".into(),
        format!("-Xmx{max_heap}"),
        "-XX:+UseParallelGC".into(),
        "--add-modules=ALL-SYSTEM".into(),
        "--add-opens".into(),
        "java.base/java.util=ALL-UNNAMED".into(),
        "--add-opens".into(),
        "java.base/java.lang=ALL-UNNAMED".into(),
    ];
    // Lombok (fréquent avec Spring) : sans l'agent, getters et constructeurs générés seraient en erreur.
    if let Some(jar) = lombok {
        a.push(format!("-javaagent:{}", jar.display()));
    }
    a.extend([
        "-jar".into(),
        launcher.display().to_string(),
        "-configuration".into(),
        config_dir(home).display().to_string(),
        "-data".into(),
        data.display().to_string(),
    ]);
    a
}

/// Version majeure dans la sortie de `java -version` (« 1.8.0_402 » → 8, « 21.0.2 » → 21).
pub fn parse_java_version(output: &str) -> Option<u32> {
    let start = output.find('"')? + 1;
    let rest = &output[start..];
    let version = &rest[..rest.find('"')?];
    let mut parts = version.split(['.', '_', '-', '+']);
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        parts.next()?.parse().ok()
    } else {
        Some(first)
    }
}

fn java_version(java: &Path) -> Option<u32> {
    let mut cmd = Command::new(java);
    cmd.arg("-version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    parse_java_version(&String::from_utf8_lossy(&out.stderr))
        .or_else(|| parse_java_version(&String::from_utf8_lossy(&out.stdout)))
}

fn java_exe(home: &Path) -> PathBuf {
    home.join("bin")
        .join(if cfg!(windows) { "java.exe" } else { "java" })
}

/// JDK installés aux emplacements habituels, du plus récent au plus ancien (par nom de dossier).
fn known_jdks() -> Vec<PathBuf> {
    let mut parents: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramW6432"] {
            if let Some(pf) = std::env::var_os(var) {
                let pf = PathBuf::from(pf);
                for vendor in [
                    "Java",
                    "Eclipse Adoptium",
                    "Microsoft",
                    "Zulu",
                    "Amazon Corretto",
                    "BellSoft",
                ] {
                    parents.push(pf.join(vendor));
                }
            }
        }
    } else if cfg!(target_os = "macos") {
        parents.push(PathBuf::from("/Library/Java/JavaVirtualMachines"));
    } else {
        parents.push(PathBuf::from("/usr/lib/jvm"));
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        parents.push(PathBuf::from(&home).join(".jdks"));
        parents.push(
            PathBuf::from(&home)
                .join(".sdkman")
                .join("candidates")
                .join("java"),
        );
    }
    let mut homes: Vec<PathBuf> = parents
        .iter()
        .filter_map(|p| std::fs::read_dir(p).ok())
        .flat_map(|d| d.flatten().map(|e| e.path()))
        .map(|p| {
            if p.join("Contents/Home").is_dir() {
                p.join("Contents/Home")
            } else {
                p
            }
        })
        .filter(|p| java_exe(p).is_file())
        .collect();
    homes.sort();
    homes.reverse();
    homes
}

/// Java capable de faire tourner le serveur : `JAVA_HOME`, le PATH, puis les JDK installés.
/// Renvoie le chemin et la version, ou la plus haute version trouvée si aucune ne suffit.
pub fn find_java() -> Result<(PathBuf, u32), Option<u32>> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(h) = std::env::var_os("JAVA_HOME") {
        candidates.push(java_exe(Path::new(&h)));
    }
    if let Some(j) = crate::which("java") {
        candidates.push(j);
    }
    candidates.extend(known_jdks().iter().map(|h| java_exe(h)));
    let mut best = None;
    for c in candidates.into_iter().filter(|c| c.is_file()) {
        match java_version(&c) {
            Some(v) if v >= MIN_JAVA => return Ok((c, v)),
            Some(v) => best = best.max(Some(v)),
            None => {}
        }
    }
    Err(best)
}

/// Lombok du dépôt Maven local, la version la plus récente.
pub fn lombok_jar() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    let dir = [".m2", "repository", "org", "projectlombok", "lombok"]
        .iter()
        .fold(PathBuf::from(home), |p, c| p.join(c));
    let mut versions: Vec<(Vec<u32>, PathBuf)> = std::fs::read_dir(&dir)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let v = e.file_name().to_string_lossy().into_owned();
            let jar = e.path().join(format!("lombok-{v}.jar"));
            let key = v
                .split(['.', '-'])
                .map(|p| p.parse().unwrap_or(0))
                .collect();
            jar.is_file().then_some((key, jar))
        })
        .collect();
    versions.sort();
    versions.pop().map(|(_, jar)| jar)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Vérifie l'archive téléchargée puis l'extrait dans [`home`] (dossier temporaire renommé à la fin :
/// une installation interrompue ne laisse jamais un serveur à moitié extrait).
pub fn install_archive(base: &Path, archive: &Path) -> Result<PathBuf, String> {
    let bytes = std::fs::read(archive).map_err(|e| e.to_string())?;
    let sum = hex(&Sha256::digest(&bytes));
    if sum != SHA256 {
        return Err(format!(
            "empreinte SHA-256 inattendue pour l'archive téléchargée ({sum}) : installation annulée"
        ));
    }
    let target = home(base);
    let tmp = base.join(format!("jdtls-{VERSION}.part"));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let result = (|| {
        let gz = flate2::read::GzDecoder::new(bytes.as_slice());
        tar::Archive::new(gz)
            .unpack(&tmp)
            .map_err(|e| e.to_string())?;
        if launcher(&tmp).is_none() {
            return Err(
                "archive sans lanceur Equinox (plugins/org.eclipse.equinox.launcher_*.jar)"
                    .to_string(),
            );
        }
        let _ = std::fs::remove_dir_all(&target);
        std::fs::rename(&tmp, &target).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result.map(|()| target)
}

/// Télécharge `url` dans `dest` avec `curl` (présent sous Windows 10+, macOS et Linux).
pub(crate) fn download(url: &str, dest: &Path) -> Result<(), String> {
    let curl = crate::install::find_tool("curl")
        .ok_or("« curl » est introuvable pour télécharger le serveur")?;
    let mut cmd = Command::new(curl);
    cmd.args(["-fsSL", "--retry", "2", "-o"]).arg(dest).arg(url);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
        // Comme les navigateurs : la révocation du certificat est vérifiée, sauf si
        // le serveur de révocation est injoignable (Schannel refuserait alors tout).
        cmd.arg("--ssl-revoke-best-effort");
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let _ = std::fs::remove_file(dest);
        return Err(format!(
            "téléchargement de {url} impossible : {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

/// Télécharge l'archive puis l'installe, avec le greffon de débogage.
pub fn download_and_install(base: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let archive = base.join(format!("jdtls-{VERSION}.tar.gz"));
    download(&url(), &archive)?;
    let result = install_archive(base, &archive);
    let _ = std::fs::remove_file(&archive);
    let home = result?;
    install_debug(base)?;
    Ok(home)
}

/// Greffon java-debug de Microsoft (Maven Central) : ajoute au serveur une session DAP
/// (`vscode.java.startDebugSession`), la résolution des classes principales et du classpath.
pub const DEBUG_VERSION: &str = "0.53.1";
const DEBUG_SHA256: &str = "4f4778d452a6a0665536f43ce4e32403a24be6593336b80dc85a322912859e24";

pub fn debug_url() -> String {
    format!(
        "https://repo1.maven.org/maven2/com/microsoft/java/com.microsoft.java.debug.plugin/{DEBUG_VERSION}/com.microsoft.java.debug.plugin-{DEBUG_VERSION}.jar"
    )
}

/// Jar du greffon dans le dossier de données d'Atlas.
pub fn debug_jar(base: &Path) -> PathBuf {
    base.join(format!("java-debug-{DEBUG_VERSION}.jar"))
}

/// Greffon installé ; `JAVA_DEBUG_JAR` désigne un autre jar.
pub fn debug_installed(base: &Path) -> Option<PathBuf> {
    if let Some(jar) = std::env::var_os("JAVA_DEBUG_JAR").map(PathBuf::from) {
        return jar.is_file().then_some(jar);
    }
    let jar = debug_jar(base);
    jar.is_file().then_some(jar)
}

/// Télécharge le greffon et vérifie son empreinte avant de le garder.
pub fn install_debug(base: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let jar = debug_jar(base);
    let tmp = base.join(format!("java-debug-{DEBUG_VERSION}.part"));
    download(&debug_url(), &tmp)?;
    let bytes = std::fs::read(&tmp).map_err(|e| e.to_string());
    let checked = bytes.and_then(|b| {
        let sum = hex(&Sha256::digest(&b));
        if sum == DEBUG_SHA256 {
            Ok(())
        } else {
            Err(format!(
                "empreinte SHA-256 inattendue pour java-debug ({sum}) : installation annulée"
            ))
        }
    });
    let result = checked.and_then(|()| std::fs::rename(&tmp, &jar).map_err(|e| e.to_string()));
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map(|()| jar)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn java_versions() {
        assert_eq!(
            parse_java_version("java version \"1.8.0_402\"\nJava(TM) SE"),
            Some(8)
        );
        assert_eq!(
            parse_java_version("openjdk version \"21.0.2\" 2024-01-16"),
            Some(21)
        );
        assert_eq!(
            parse_java_version("java version \"24.0.1\" 2025-04-15"),
            Some(24)
        );
        assert_eq!(
            parse_java_version("openjdk version \"25-ea\" 2025-09-16"),
            Some(25)
        );
        assert_eq!(parse_java_version("pas de version"), None);
    }

    #[test]
    fn launcher_and_args() {
        let dir = tempfile::tempdir().unwrap();
        let plugins = dir.path().join("plugins");
        std::fs::create_dir_all(&plugins).unwrap();
        std::fs::write(
            plugins.join("org.eclipse.equinox.launcher.win32.win32.x86_64_1.2.jar"),
            "",
        )
        .unwrap();
        assert!(
            launcher(dir.path()).is_none(),
            "variante propre à un système ignorée"
        );
        std::fs::write(
            plugins.join("org.eclipse.equinox.launcher_1.7.0.v2025.jar"),
            "",
        )
        .unwrap();
        let jar = launcher(dir.path()).unwrap();
        assert!(jar.ends_with("org.eclipse.equinox.launcher_1.7.0.v2025.jar"));

        let data = Path::new("/data/projet");
        let a = args(
            dir.path(),
            &jar,
            data,
            Some(Path::new("/m2/lombok.jar")),
            "2G",
        );
        assert!(a.contains(&"-Xmx2G".to_string()));
        assert!(a.contains(&"-Djava.import.generatesMetadataFilesAtProjectRoot=false".to_string()));
        assert!(
            a.iter()
                .any(|x| x.starts_with("-javaagent:") && x.ends_with("lombok.jar"))
        );
        let i = a.iter().position(|x| x == "-jar").unwrap();
        assert!(
            i > a.iter().position(|x| x.starts_with("-javaagent:")).unwrap(),
            "l'agent avant -jar"
        );
        assert_eq!(a.last().unwrap(), &data.display().to_string());
    }

    #[test]
    fn data_dir_is_stable_and_per_project() {
        let base = Path::new("/base");
        let a = data_dir(base, Path::new("C:/projets/api"));
        if cfg!(windows) {
            assert_eq!(
                a,
                data_dir(base, Path::new("c:/Projets/API")),
                "insensible à la casse"
            );
        }
        assert_ne!(a, data_dir(base, Path::new("C:/autres/api")));
        assert!(a.file_name().unwrap().to_string_lossy().starts_with("api-"));
    }

    #[test]
    fn rejects_archive_with_wrong_checksum() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("a.tar.gz");
        std::fs::write(&archive, b"pas une archive").unwrap();
        let e = install_archive(dir.path(), &archive).unwrap_err();
        assert!(e.contains("SHA-256"));
        assert!(!home(dir.path()).exists());
    }
}
