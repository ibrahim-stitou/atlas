// Pas de fenêtre console en plus de l'application sous Windows (en release).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    lumen_desktop_lib::run()
}
