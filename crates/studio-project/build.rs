fn main() {
    // include_dir! does not track new files on stable; rescan the whole starter tree.
    println!("cargo:rerun-if-changed=../../starter");
    println!("cargo:rerun-if-changed=build.rs");
}
