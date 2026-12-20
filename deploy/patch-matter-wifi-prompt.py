from pathlib import Path
path = Path("/opt/gateway-runtime/node_modules/@matter/protocol/dist/esm/peer/ControllerCommissioningFlow.js")
text = path.read_text()
if "stationRequestMatterWifi" in text:
    print("already patched")
    raise SystemExit(0)
old_step = '''      if (this.commissioningOptions.wifiNetwork !== void 0) {
        this.commissioningSteps.push({
          stepNumber: 16,
          // includes step 17
          subStepNumber: 2,
          name: "NetworkCommissioning.Wifi",
          reArmFailsafe: true,
          stepLogic: () => this.#configureNetworkWifi()
        });
      }
'''
new_step = '''      this.commissioningSteps.push({
        stepNumber: 16,
        // includes step 17
        subStepNumber: 2,
        name: "NetworkCommissioning.Wifi",
        reArmFailsafe: true,
        stepLogic: () => this.#configureNetworkWifi()
      });
'''
old_fn = '''  async #configureNetworkWifi() {
    if (this.commissioningOptions.wifiNetwork === void 0) {
      logger.debug("WiFi network is not configured");
      return {
        code: 2 /* Skipped */,
        breadcrumb: this.lastBreadcrumb
      };
    }
'''
new_fn = '''  async #configureNetworkWifi() {
    const rootFeatures = this.collectedCommissioningData.networkFeatures?.find(
      ({ endpointId }) => endpointId === 0
    )?.value;
    const featuresKnown = rootFeatures !== void 0;
    const threadAvailable = featuresKnown && rootFeatures.threadNetworkInterface === true && this.commissioningOptions.threadNetwork?.operationalDataset;
    const wifiAvailable = featuresKnown && rootFeatures.wiFiNetworkInterface === true;
    if (this.collectedCommissioningData.successfullyConnectedToNetwork || threadAvailable || (featuresKnown && !wifiAvailable)) {
      logger.debug("Wi-Fi configuration is not required for this device");
      return {
        code: 2 /* Skipped */,
        breadcrumb: this.lastBreadcrumb
      };
    }
    if (wifiAvailable && (this.commissioningOptions.wifiNetwork === void 0 || !this.commissioningOptions.wifiNetwork.wifiSsid)) {
      const provided = await globalThis.stationRequestMatterWifi();
      if (!provided?.wifiSsid) {
        throw new WifiOrThreadNetworkCredentialsNotConfiguredError("Wi-Fi credentials were not provided");
      }
      this.commissioningOptions.wifiNetwork = {
        wifiSsid: provided.wifiSsid,
        wifiCredentials: provided.wifiCredentials ?? ""
      };
    }
    if (this.commissioningOptions.wifiNetwork === void 0) {
      logger.debug("WiFi network is not configured");
      return {
        code: 2 /* Skipped */,
        breadcrumb: this.lastBreadcrumb
      };
    }
'''
hook = '''
globalThis.stationRequestMatterWifi = async () => {
  const response = await fetch("http://127.0.0.1:4180/api/station/matter/wifi-challenge", { method: "POST" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ssid) {
    throw new Error(body.error || "Wi-Fi credentials were not provided");
  }
  return { wifiSsid: body.ssid, wifiCredentials: body.credentials ?? "" };
};
'''
if old_step not in text or old_fn not in text:
    raise SystemExit("commissioning flow markers not found")
backup = path.with_suffix(".js.station-bak")
if not backup.exists():
    backup.write_text(text)
text = text.replace(old_step, new_step, 1).replace(old_fn, new_fn, 1)
marker = 'const logger = Logger.get("ControllerCommissioner");\n'
if marker not in text:
    raise SystemExit("logger marker missing")
text = text.replace(marker, hook + "\n" + marker, 1)
path.write_text(text)
print("patched")
