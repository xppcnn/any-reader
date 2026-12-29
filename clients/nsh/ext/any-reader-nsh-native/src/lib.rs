//! Native module for the Any Reader NSH client (`any-reader-nsh-native`).
//! M0 exposes device metadata helpers; M2 will add PDFium (`pdfium-render`)
//! rendering & text geometry APIs to this crate.

use nsh_core::prelude::*;

/// Exports native modules to TSX (`import { DeviceInfo } from "any-reader-nsh-native"`).
#[native_module("any-reader-nsh-native")]
fn native(registry: &mut Registry) {
    registry.module::<DeviceInfo>();
}

/// Device metadata exposed to the NSH client for default token labels and sync attribution.
#[module]
pub struct DeviceInfo;

#[module]
impl DeviceInfo {
    /// Returns the compile-time target OS identifier (e.g. `"macos"`, `"ios"`, `"android"`).
    pub fn platform() -> String {
        std::env::consts::OS.to_owned()
    }

    /// Returns a human-readable default device name for Bearer device tokens.
    pub fn default_name() -> String {
        let label = match std::env::consts::OS {
            "macos" => "macOS",
            "ios" => "iOS",
            "android" => "Android",
            "windows" => "Windows",
            "linux" => "Linux",
            other => other,
        };
        format!("Any Reader ({label})")
    }
}
