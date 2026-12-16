import { useCallback, useEffect, useRef, useState } from "react";
import type { MqttClient } from "mqtt";

import {
  buildCommand,
  parseStatus,
  parseTelemetry,
  topicsFor,
  type ActuatorKey,
  type DeviceStatus,
  type DeviceTelemetry,
} from "@/lib/mqtt-feed";

export interface MqttConfig {
  url: string;
  base: string;
  username: string;
  password: string;
}

export type BrokerState = "idle" | "connecting" | "connected" | "offline";

interface Options {
  /** Connects while a config is given, disconnects when it is null. */
  config: MqttConfig | null;
  onTelemetry: (telemetry: DeviceTelemetry) => void;
  onStatus: (status: DeviceStatus) => void;
}

/**
 * Keeps one browser WebSocket connection to the broker, subscribes to the device's
 * telemetry and status topics and publishes commands. Credentials live only in memory.
 */
export function useMqttFeed({ config, onTelemetry, onStatus }: Options) {
  const [brokerState, setBrokerState] = useState<BrokerState>("idle");
  const [error, setError] = useState("");
  const clientRef = useRef<MqttClient | null>(null);
  const cmdTopicRef = useRef("");
  const handlers = useRef({ onTelemetry, onStatus });
  handlers.current = { onTelemetry, onStatus };

  useEffect(() => {
    if (!config) {
      setBrokerState("idle");
      return;
    }

    let cancelled = false;
    const topics = topicsFor(config.base);
    cmdTopicRef.current = topics.cmd;
    setBrokerState("connecting");
    setError("");

    void (async () => {
      try {
        const mod = await import("mqtt");
        if (cancelled) return;
        const connect = mod.connect ?? mod.default.connect;
        const client = connect(config.url, {
          clientId: `compostiq-web-${Math.random().toString(16).slice(2, 10)}`,
          ...(config.username ? { username: config.username } : {}),
          ...(config.password ? { password: config.password } : {}),
          reconnectPeriod: 3000,
          connectTimeout: 8000,
          clean: true,
        });
        clientRef.current = client;

        client.on("connect", () => {
          setBrokerState("connected");
          setError("");
          client.subscribe([topics.telemetry, topics.status], (err) => {
            if (err) setError(`Could not subscribe: ${err.message}`);
          });
        });
        client.on("close", () => setBrokerState("offline"));
        client.on("offline", () => setBrokerState("offline"));
        client.on("error", (err) => setError(err.message || "Could not reach the broker."));
        client.on("message", (topic, payload) => {
          try {
            const text = payload.toString();
            if (topic === topics.telemetry) handlers.current.onTelemetry(parseTelemetry(text));
            else if (topic === topics.status) handlers.current.onStatus(parseStatus(text));
          } catch {
            // Ignore malformed messages; the next one will replace it.
          }
        });
      } catch (err) {
        setBrokerState("offline");
        setError(err instanceof Error ? err.message : "Could not start the MQTT connection.");
      }
    })();

    return () => {
      cancelled = true;
      clientRef.current?.end(true);
      clientRef.current = null;
    };
  }, [config]);

  const sendCommand = useCallback((device: ActuatorKey, on: boolean) => {
    const client = clientRef.current;
    if (!client || !client.connected) return false;
    client.publish(cmdTopicRef.current, buildCommand(device, on), { qos: 0 });
    return true;
  }, []);

  return { brokerState, error, sendCommand };
}
