import React from 'react';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Switch from '@mui/material/Switch';
import FormControlLabel from '@mui/material/FormControlLabel';
import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import Typography from '@mui/material/Typography';

import { I18n, type AdminConnection } from '@iobroker/gui-components';

import { asString, asNumber, asBoolean } from '../nativeUtils';

export interface ConnectionTabProps {
    native: Record<string, unknown>;
    onChange: (attr: string, value: unknown) => void;
    socket: AdminConnection;
    instanceId: string;
}

interface ConnectionTabState {
    testing: boolean;
    testResult?: { http: { ok: boolean; error?: string }; mqtt: { ok: boolean; error?: string } };
}

/**
 * A single Host/IP plus one secure/insecure toggle drives both the HTTP (write) side and the MQTT
 * (read) side - verified against real setups, it's always the same device, and openWB always
 * serves both protocols on their standard port for the chosen security level (https/443 + mqtts/
 * 8883, or http/80 + mqtt/1883), so there is no separate port field to configure. The username/
 * password, if set, is a normal openWB user account - used for both the HTTP simpleAPI and the
 * MQTT broker. Leave both empty for anonymous access (the default unless openWB's user management
 * is active).
 */
export default class ConnectionTab extends React.Component<ConnectionTabProps, ConnectionTabState> {
    public constructor(props: ConnectionTabProps) {
        super(props);
        this.state = { testing: false };
    }

    private testConnection = async (): Promise<void> => {
        const { native, socket, instanceId } = this.props;
        this.setState({ testing: true, testResult: undefined });
        const response = await socket.sendTo(instanceId, 'testConnection', {
            host: native.host,
            secure: asBoolean(native.secure, false),
            username: native.username,
            password: native.password,
            requestTimeoutMs: asNumber(native.requestTimeoutMs, 5000),
        });
        const result = response as ConnectionTabState['testResult'];
        this.setState({ testing: false, testResult: result });
    };

    /** @returns a checkmark/cross line for one half of the combined test result */
    private renderResultLine(
        label: string,
        result: { ok: boolean; error?: string } | undefined,
    ): React.JSX.Element | null {
        if (!result) {
            return null;
        }
        return (
            <div style={{ color: result.ok ? '#2e7d32' : '#c62828', fontSize: 13 }}>
                {result.ok ? '✓' : '✗'} {label}
                {!result.ok && result.error ? `: ${result.error}` : ''}
            </div>
        );
    }

    /** @returns the connection settings form */
    render(): React.JSX.Element {
        const native = this.props.native;

        return (
            <div>
                <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                    <TextField
                        label={I18n.t('Host / IP address')}
                        helperText={I18n.t('Hostname or IP address of the openWB device')}
                        style={{ minWidth: 320 }}
                        value={asString(native.host, '')}
                        onChange={e => this.props.onChange('host', e.target.value)}
                        margin="normal"
                    />
                    <FormControlLabel
                        style={{ marginTop: 8 }}
                        control={
                            <Switch
                                checked={asBoolean(native.secure, false)}
                                onChange={e => this.props.onChange('secure', e.target.checked)}
                            />
                        }
                        label={I18n.t('Secure (HTTPS/MQTTS)')}
                    />
                </div>
                <div style={{ fontSize: 12, color: '#9AA3AE', marginTop: -8, marginBottom: 8 }}>
                    {I18n.t(
                        "openWB's HTTPS/MQTTS certificate is self-signed - this is accepted automatically, there is no CA-signed alternative.",
                    )}
                </div>

                <div style={{ display: 'flex', gap: 14 }}>
                    <TextField
                        label={I18n.t('Username')}
                        helperText={I18n.t('openWB user account - leave empty for anonymous access')}
                        style={{ minWidth: 220 }}
                        value={asString(native.username, '')}
                        onChange={e => this.props.onChange('username', e.target.value)}
                        margin="normal"
                    />
                    <TextField
                        label={I18n.t('Password')}
                        type="password"
                        style={{ minWidth: 220 }}
                        value={asString(native.password, '')}
                        onChange={e => this.props.onChange('password', e.target.value)}
                        margin="normal"
                    />
                </div>

                <div style={{ marginTop: 8, marginBottom: 16 }}>
                    <Button
                        variant="contained"
                        color="primary"
                        onClick={() => void this.testConnection()}
                        disabled={this.state.testing}
                    >
                        {I18n.t('Test connection')}
                    </Button>
                    {this.state.testResult && (
                        <div style={{ marginTop: 8 }}>
                            {this.renderResultLine(I18n.t('HTTP (writes)'), this.state.testResult.http)}
                            {this.renderResultLine(I18n.t('MQTT (reads)'), this.state.testResult.mqtt)}
                        </div>
                    )}
                </div>

                <Accordion>
                    <AccordionSummary expandIcon={<span>&#9660;</span>}>
                        <Typography>{I18n.t('Advanced')}</Typography>
                    </AccordionSummary>
                    <AccordionDetails style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <TextField
                            label={I18n.t('Request timeout (ms)')}
                            type="number"
                            style={{ minWidth: 160 }}
                            value={asNumber(native.requestTimeoutMs, 5000)}
                            onChange={e => this.props.onChange('requestTimeoutMs', Number(e.target.value))}
                            margin="normal"
                        />
                    </AccordionDetails>
                </Accordion>
            </div>
        );
    }
}
