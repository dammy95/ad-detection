#!/usr/bin/env python3
"""
Build script for Ad Detector Chrome Extension
"""
import os
import shutil
import json
import zipfile
from pathlib import Path

def create_build_directory():
    """Create a clean build directory"""
    build_dir = Path("build")
    if build_dir.exists():
        shutil.rmtree(build_dir)
    build_dir.mkdir()
    return build_dir

def copy_extension_files(build_dir: Path):
    """Copy extension files to build directory"""
    extension_dir = Path("extension")
    
    # Files to copy
    files_to_copy = [
        "manifest.json",
        "popup/popup.html",
        "popup/popup.js", 
        "popup/options.html",
        "popup/options.js",
        "popup/styles.css",
        "scripts/content.js",
        "images/icon-16.png"
    ]
    
    for file_path in files_to_copy:
        src = extension_dir / file_path
        if src.exists():
            dst = build_dir / file_path
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
        else:
            print(f"Warning: {file_path} not found")

def update_manifest_for_production(build_dir: Path, api_domain: str = None):
    """Update manifest.json for production build"""
    manifest_path = build_dir / "manifest.json"
    
    with open(manifest_path, 'r') as f:
        manifest = json.load(f)
    
    # Update version for production
    if not api_domain:
        # Remove localhost permissions for production
        manifest["host_permissions"] = [
            perm for perm in manifest["host_permissions"] 
            if not perm.startswith("http://localhost")
        ]
        
        # Update CSP to remove localhost
        if "content_security_policy" in manifest:
            csp = manifest["content_security_policy"]["extension_pages"]
            csp = csp.replace("http://localhost:5050", "")
            manifest["content_security_policy"]["extension_pages"] = csp
    
    # Update API domain if provided
    if api_domain:
        # Replace placeholder domain with actual domain
        for i, perm in enumerate(manifest["host_permissions"]):
            if "api.yourdomain.com" in perm:
                manifest["host_permissions"][i] = perm.replace("api.yourdomain.com", api_domain)
        
        if "content_security_policy" in manifest:
            csp = manifest["content_security_policy"]["extension_pages"]
            csp = csp.replace("api.yourdomain.com", api_domain)
            manifest["content_security_policy"]["extension_pages"] = csp
    
    with open(manifest_path, 'w') as f:
        json.dump(manifest, f, indent=2)

def create_zip_package(build_dir: Path, output_name: str = "ad-detector-extension.zip"):
    """Create a ZIP package for Chrome Web Store submission"""
    zip_path = Path(output_name)
    
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zipf:
        for file_path in build_dir.rglob('*'):
            if file_path.is_file():
                arcname = file_path.relative_to(build_dir)
                zipf.write(file_path, arcname)
    
    print(f"Created extension package: {zip_path}")
    return zip_path

def main():
    """Main build process"""
    import argparse
    
    parser = argparse.ArgumentParser(description='Build Ad Detector Chrome Extension')
    parser.add_argument('--api-domain', help='API domain for production (e.g., api.yourdomain.com)')
    parser.add_argument('--output', default='ad-detector-extension.zip', help='Output ZIP filename')
    parser.add_argument('--dev', action='store_true', help='Build for development (keep localhost)')
    
    args = parser.parse_args()
    
    print("Building Ad Detector Chrome Extension...")
    
    # Create build directory
    build_dir = create_build_directory()
    print(f"Created build directory: {build_dir}")
    
    # Copy extension files
    copy_extension_files(build_dir)
    print("Copied extension files")
    
    # Update manifest for production
    if not args.dev:
        update_manifest_for_production(build_dir, args.api_domain)
        print("Updated manifest for production")
    else:
        print("Keeping development configuration")
    
    # Create ZIP package
    zip_path = create_zip_package(build_dir, args.output)
    
    print(f"\nBuild complete!")
    print(f"Extension package: {zip_path}")
    print(f"Build directory: {build_dir}")
    
    if not args.dev:
        print("\nFor Chrome Web Store submission:")
        print(f"1. Upload {zip_path} to Chrome Web Store Developer Dashboard")
        print("2. Fill in store listing details")
        print("3. Submit for review")

if __name__ == "__main__":
    main()
