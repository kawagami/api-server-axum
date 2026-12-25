// include_dir! 不會自己偵測檔案增減，後台打包結果換了要重編
fn main() {
    println!("cargo:rerun-if-changed=static/web");
}
