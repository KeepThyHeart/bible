# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.10.0.schema.json
PackageIdentifier: {{PACKAGE_ID}}
PackageVersion: {{VERSION}}
InstallerLocale: en-US
InstallerType: nullsoft
Scope: user
InstallModes:
  - interactive
  - silent
  - silentWithProgress
InstallerSwitches:
  Silent: /S /currentuser
  SilentWithProgress: /S /currentuser
UpgradeBehavior: install
ProductCode: '{{PRODUCT_CODE}}'
ReleaseDate: {{RELEASE_DATE}}
Installers:
  - Architecture: x64
    InstallerUrl: {{INSTALLER_URL}}
    InstallerSha256: {{SHA256}}
    AppsAndFeaturesEntries:
      - DisplayName: {{PRODUCT_NAME}}
        ProductCode: '{{PRODUCT_CODE}}'
ManifestType: installer
ManifestVersion: 1.10.0
