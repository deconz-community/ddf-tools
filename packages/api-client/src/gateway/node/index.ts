// Everything of `/gateway`, plus what only runs on Node (SSDP).
export * from "../index.js";
export {
  discoverSsdp,
  type DiscoverSsdpOptions,
  type SsdpGateway,
  type SsdpSocket,
} from "./ssdp.js";
