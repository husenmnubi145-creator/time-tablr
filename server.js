require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const cron = require('node-cron');

const app = express();
app.use(cors());
app.use(express.json());

const DB_FILE = path.join(__dirname, 'db.json');

function loadDB() {
    if (!fs.existsSync(DB_FILE)) {
        const initial = { users: [], classes: [] };
        fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
        return initial;
    }
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB(data) {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

async function sendSmsSafe(phone, message) {
    const apiKey = process.env.AT_API_KEY;
    const username = process.env.AT_USERNAME || 'sandbox';

    if (!apiKey || apiKey === 'weka_api_key_yako_hapa') {
        console.log(`[SIMULATED SMS -> ${phone}]: ${message}`);
        return;
    }

    const AfricasTalking = require('africastalking')({ apiKey, username });
    await AfricasTalking.SMS.send({ to: [phone], message });
}

app.post('/api/send-otp', async (req, res) => {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ success: false, message: 'Weka namba ya simu' });

    const otp = Math.floor(1000 + Math.random() * 9000).toString();
    const db = loadDB();
    const existing = db.users.find(u => u.phone === phone);

    if (existing) {
        existing.otp = otp;
        existing.verified = 0;
    } else {
        db.users.push({ id: Date.now(), phone, otp, verified: 0 });
    }
    saveDB(db);

    try {
        await sendSmsSafe(phone, `ClassTime: Namba yako ya uthibitisho ni ${otp}`);
        res.json({ success: true, message: 'Code imetengenezwa (angalia terminal kwa majaribio).' });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/verify-otp', (req, res) => {
    const { phone, otp } = req.body;
    const db = loadDB();
    const user = db.users.find(u => u.phone === phone && u.otp === otp);
    if (!user) return res.status(400).json({ success: false, message: 'Code si sahihi' });

    user.verified = 1;
    saveDB(db);
    res.json({ success: true, message: 'Namba imethibitishwa!' });
});

app.post('/api/classes', (req, res) => {
    const { phone, course_code, course_name, day_of_week, start_time, end_time, venue } = req.body;
    const db = loadDB();
    const newClass = {
        id: Date.now(),
        phone: phone || '',
        course_code,
        course_name,
        day_of_week,
        start_time,
        end_time,
        venue
    };
    db.classes.push(newClass);
    saveDB(db);
    res.json({ success: true, id: newClass.id, data: newClass });
});

app.get('/api/classes', (req, res) => {
    const db = loadDB();
    res.json(db.classes);
});

cron.schedule('* * * * *', async () => {
    const now = new Date();
    const future = new Date(now.getTime() + 30 * 60000);
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const targetDay = days[future.getDay()];
    const targetTime = future.toTimeString().slice(0, 5);

    const db = loadDB();
    for (const cls of db.classes) {
        const user = db.users.find(u => u.phone === cls.phone && u.verified === 1);
        if (user && cls.day_of_week === targetDay && cls.start_time === targetTime) {
            await sendSmsSafe(
                cls.phone,
                `Kikumbusho: Kipindi cha ${cls.course_code} (${cls.course_name}) kinaanza saa ${cls.start_time} ukumbi wa ${cls.venue}.`
            ).catch(console.error);
        }
    }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server inafanya kazi kwenye port ${PORT}`));