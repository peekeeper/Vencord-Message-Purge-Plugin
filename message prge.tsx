/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import {
    openModal,
    ModalRoot,
    ModalHeader,
    ModalContent,
    ModalFooter,
    ModalCloseButton,
    ModalSize,
} from "@utils/modal";
import {
    Menu,
    RestAPI,
    UserStore,
    FluxDispatcher,
    ChannelStore,
    Toasts,
    Button,
    Forms,
    TextInput,
    React,
} from "@webpack/common";

// ── Settings ────────────────────────────────────────────────────────
const settings = definePluginSettings({
    deleteDelay: {
        type: OptionType.SLIDER,
        description: "Delay between each message deletion (ms). Higher = safer from rate limits.",
        markers: [800, 1200, 1500, 2000, 2500, 3000, 4000, 5000],
        default: 1500,
        stickToMarkers: false,
    },
    searchDelay: {
        type: OptionType.SLIDER,
        description: "Delay between search API calls (ms).",
        markers: [500, 1000, 1500, 2000, 3000],
        default: 1000,
        stickToMarkers: false,
    },
});

// ── Helpers ─────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const jitter = (ms: number) => ms + Math.floor(Math.random() * 300);

let isPurging = false;
let shouldCancel = false;

async function searchMessages(
    channelId: string,
    authorId: string,
    beforeId?: string
): Promise<any[]> {
    const params = new URLSearchParams();
    params.append("author_id", authorId);
    if (beforeId) params.append("max_id", beforeId);

    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return [];

    let url: string;
    if (channel.guild_id) {
        url = `/guilds/${channel.guild_id}/messages/search?channel_id=${channelId}&${params.toString()}`;
    } else {
        url = `/channels/${channelId}/messages/search?${params.toString()}`;
    }

    try {
        const res = await RestAPI.get({ url });
        if (res?.body?.messages) {
            return res.body.messages.map(
                (group: any[]) => group.find((m: any) => m.hit) ?? group[0]
            );
        }
    } catch (e: any) {
        if (e?.status === 429) {
            const retryAfter = e?.body?.retry_after ?? 5;
            Toasts.show({
                id: Toasts.genId(),
                message: `Rate limited! Waiting ${Math.ceil(retryAfter)}s...`,
                type: Toasts.Type.WARNING,
            });
            await sleep(retryAfter * 1000 + 1000);
            return searchMessages(channelId, authorId, beforeId);
        }
        console.error("[PurgeMessages] Search error:", e);
    }
    return [];
}

async function deleteMessage(channelId: string, messageId: string): Promise<boolean> {
    try {
        await RestAPI.del({
            url: `/channels/${channelId}/messages/${messageId}`,
        });
        FluxDispatcher.dispatch({
            type: "MESSAGE_DELETE",
            channelId,
            id: messageId,
        });
        return true;
    } catch (e: any) {
        if (e?.status === 429) {
            const retryAfter = e?.body?.retry_after ?? 5;
            Toasts.show({
                id: Toasts.genId(),
                message: `Rate limited! Waiting ${Math.ceil(retryAfter)}s...`,
                type: Toasts.Type.WARNING,
            });
            await sleep(retryAfter * 1000 + 1000);
            return deleteMessage(channelId, messageId);
        }
        if (e?.status === 403) return false;
        console.error("[PurgeMessages] Delete error:", e);
        return false;
    }
}

async function purgeMessages(channelId: string, count: number) {
    if (isPurging) {
        Toasts.show({
            id: Toasts.genId(),
            message: "A purge is already running!",
            type: Toasts.Type.FAILURE,
        });
        return;
    }

    isPurging = true;
    shouldCancel = false;

    const authorId = UserStore.getCurrentUser().id;
    let deleted = 0;
    let lastId: string | undefined;
    let consecutiveEmpty = 0;

    Toasts.show({
        id: Toasts.genId(),
        message: `Purging up to ${count} messages...`,
        type: Toasts.Type.MESSAGE,
    });

    try {
        while (deleted < count && !shouldCancel) {
            const messages = await searchMessages(channelId, authorId, lastId);

            if (!messages.length) {
                consecutiveEmpty++;
                if (consecutiveEmpty >= 3) break;
                await sleep(jitter(settings.store.searchDelay));
                continue;
            }
            consecutiveEmpty = 0;

            for (const msg of messages) {
                if (deleted >= count || shouldCancel) break;

                const success = await deleteMessage(channelId, msg.id);
                if (success) {
                    deleted++;
                    if (deleted % 10 === 0) {
                        Toasts.show({
                            id: Toasts.genId(),
                            message: `Purged ${deleted}/${count} messages...`,
                            type: Toasts.Type.MESSAGE,
                        });
                    }
                }

                lastId = msg.id;
                await sleep(jitter(settings.store.deleteDelay));
            }

            await sleep(jitter(settings.store.searchDelay));
        }
    } finally {
        isPurging = false;
    }

    const reason = shouldCancel ? "Cancelled" : "Done";
    Toasts.show({
        id: Toasts.genId(),
        message: `${reason}! Deleted ${deleted} message${deleted !== 1 ? "s" : ""}.`,
        type: shouldCancel ? Toasts.Type.WARNING : Toasts.Type.SUCCESS,
    });
}

// ── Modal Components ────────────────────────────────────────────────

function CountModal({ rootProps, channelId }: { rootProps: any; channelId: string; }) {
    const [value, setValue] = React.useState("");
    const [error, setError] = React.useState("");

    const onSubmit = () => {
        const count = parseInt(value.trim(), 10);
        if (isNaN(count) || count < 1) {
            setError("Please enter a valid number greater than 0.");
            return;
        }
        rootProps.onClose();
        openConfirmModal(channelId, count);
    };

    return (
        <ModalRoot {...rootProps} size={ModalSize.SMALL}>
            <ModalHeader>
                <Forms.FormTitle tag="h2" style={{ margin: 0 }}>
                    Purge My Messages
                </Forms.FormTitle>
                <ModalCloseButton onClick={rootProps.onClose} />
            </ModalHeader>

            <ModalContent style={{ padding: "16px" }}>
                <Forms.FormText style={{ marginBottom: 12 }}>
                    How many of <strong>your</strong> messages do you want to delete in this channel?
                </Forms.FormText>

                <TextInput
                    placeholder="e.g. 50, 100, 500"
                    value={value}
                    onChange={(v: string) => {
                        setValue(v);
                        setError("");
                    }}
                    onKeyDown={(e: any) => {
                        if (e.key === "Enter") onSubmit();
                    }}
                    autoFocus
                />

                {error && (
                    <Forms.FormText style={{ color: "var(--text-danger)", marginTop: 8 }}>
                        {error}
                    </Forms.FormText>
                )}
            </ModalContent>

            <ModalFooter>
                <Button onClick={onSubmit} color={Button.Colors.RED}>
                    Next
                </Button>
                <Button
                    onClick={rootProps.onClose}
                    color={Button.Colors.TRANSPARENT}
                    look={Button.Looks.LINK}
                >
                    Cancel
                </Button>
            </ModalFooter>
        </ModalRoot>
    );
}

function ConfirmModal({ rootProps, channelId, count }: { rootProps: any; channelId: string; count: number; }) {
    return (
        <ModalRoot {...rootProps} size={ModalSize.SMALL}>
            <ModalHeader>
                <Forms.FormTitle tag="h2" style={{ margin: 0, color: "var(--text-danger)" }}>
                    Are you sure?
                </Forms.FormTitle>
                <ModalCloseButton onClick={rootProps.onClose} />
            </ModalHeader>

            <ModalContent style={{ padding: "16px" }}>
                <Forms.FormText>
                    You are about to delete up to <strong>{count}</strong> of your messages in this channel.
                </Forms.FormText>
                <Forms.FormText style={{ marginTop: 12, color: "var(--text-danger)" }}>
                    This action is <strong>irreversible</strong>. Messages will be permanently deleted from Discord.
                </Forms.FormText>
                <Forms.FormText style={{ marginTop: 12, opacity: 0.7 }}>
                    A ~{settings.store.deleteDelay}ms delay is used between deletions to avoid rate limits.
                </Forms.FormText>
            </ModalContent>

            <ModalFooter>
                <Button
                    onClick={() => {
                        rootProps.onClose();
                        purgeMessages(channelId, count);
                    }}
                    color={Button.Colors.RED}
                >
                    Yes, Purge {count} Messages
                </Button>
                <Button
                    onClick={rootProps.onClose}
                    color={Button.Colors.TRANSPARENT}
                    look={Button.Looks.LINK}
                >
                    Cancel
                </Button>
            </ModalFooter>
        </ModalRoot>
    );
}

function openCountModal(channelId: string) {
    openModal(props => <CountModal rootProps={props} channelId={channelId} />);
}

function openConfirmModal(channelId: string, count: number) {
    openModal(props => <ConfirmModal rootProps={props} channelId={channelId} count={count} />);
}

// ── Context Menu Patch ──────────────────────────────────────────────

const messageContextMenuPatch: NavContextMenuPatchCallback = (children, props) => {
    if (!props?.message?.channel_id) return;

    const channelId = props.message.channel_id;

    children.push(
        <Menu.MenuSeparator />,
        <Menu.MenuItem
            id="vc-purge-messages"
            label="Purge My Messages"
            color="danger"
            action={() => openCountModal(channelId)}
        />
    );

    if (isPurging) {
        children.push(
            <Menu.MenuItem
                id="vc-purge-cancel"
                label="Cancel Purge"
                color="danger"
                action={() => {
                    shouldCancel = true;
                    Toasts.show({
                        id: Toasts.genId(),
                        message: "Cancelling purge after current deletion...",
                        type: Toasts.Type.WARNING,
                    });
                }}
            />
        );
    }
};

// ── Plugin Definition ───────────────────────────────────────────────

export default definePlugin({
    name: "PurgeMessages",
    description: "Adds a context menu button to bulk-delete your own messages in a channel with rate-limit-safe delays.",
    authors: [{ name: "You", id: 0n }],
    settings,

    contextMenus: {
        "message": messageContextMenuPatch,
    },
});
