
const { Expo } = require("expo-server-sdk");

const expo = new Expo();

async function sendPushNotifications(
    tokens,
    title,
    body,
    data = {},
    image = null
) {
    const messages = [];
    let invalidTokens = 0;

    for (const token of tokens) {
        if (!Expo.isExpoPushToken(token)) {
            invalidTokens++;
            continue;
        }

        const message = {
            to: token,
            sound: "default",
            title,
            body,
            data: {
                ...data,
                ...(image ? { image } : {}),
            },
            priority: "high",
            channelId: "default",
        };

        // Add rich image content when an image URL exists
        if (image) {
            message.richContent = {
                image,
            };

            // Required for iOS notification service extension
            message.mutableContent = true;
        }

        messages.push(message);
    }

    const chunks = expo.chunkPushNotifications(messages);

    const tickets = [];
    let failedChunks = 0;

    for (const chunk of chunks) {
        try {
            const result = await expo.sendPushNotificationsAsync(chunk);
            tickets.push(...result);
        } catch (error) {
            failedChunks++;
            console.error("Expo chunk error:", error);
        }
    }

    return {
        tickets,
        failedChunks,
        totalMessages: messages.length,
        invalidTokens,
    };
}

module.exports = {
    sendPushNotifications,
};
