//! Canal « préversions » : même programme de mise à jour que le canal stable, autre fichier
//! `latest.json`. Le résultat a la forme de celui de `plugin:updater|check`, si bien que la page
//! construit un `Update` ordinaire et télécharge/installe par le greffon (signature vérifiée).

use serde::Serialize;
use tauri::{Manager, Runtime, Url, Webview};
use tauri_plugin_updater::UpdaterExt;

use crate::{CmdResult, err};

/// Release fixe du dépôt public, dont le `latest.json` décrit la version la plus récente,
/// préversion ou non (remplacé à chaque publication par le workflow Release).
pub const PREVIEW_ENDPOINT: &str =
    "https://github.com/ibrahim-stitou/lumen-releases/releases/download/preversions/latest.json";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    rid: tauri::ResourceId,
    current_version: String,
    version: String,
    date: Option<String>,
    body: Option<String>,
    raw_json: serde_json::Value,
}

#[tauri::command]
pub async fn check_preview_update<R: Runtime>(webview: Webview<R>) -> CmdResult<Option<Metadata>> {
    let url = Url::parse(PREVIEW_ENDPOINT).map_err(err)?;
    let updater = webview
        .updater_builder()
        .endpoints(vec![url])
        .map_err(err)?
        .build()
        .map_err(err)?;
    let Some(update) = updater.check().await.map_err(err)? else {
        return Ok(None);
    };
    Ok(Some(Metadata {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date: update.date.map(|d| d.to_string()),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn preview_endpoint_is_a_valid_url_on_the_public_repo() {
        let url = tauri::Url::parse(super::PREVIEW_ENDPOINT).unwrap();
        assert_eq!(url.host_str(), Some("github.com"));
        assert!(url.path().starts_with("/ibrahim-stitou/lumen-releases/"));
    }
}
