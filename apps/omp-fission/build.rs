// Windows takes the taskbar/Explorer icon from the executable resource.
fn main() {
    #[cfg(target_os = "windows")]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("Resources/AppIcon.ico");
        res.set("ProductName", "omp");
        res.set("FileDescription", "omp desktop");
        res.compile().expect("embed Windows icon");
    }
}
