require('dotenv').config();
const express = require('express');
const cors = require('cors');
const sinapiRoutes = require('./routes/sinapiRoutes');
const auditoriaRoutes = require('./routes/auditoriaRoutes');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

app.use('/api/sinapi', sinapiRoutes);
app.use('/api/auditorias', auditoriaRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`api_sinapi rodando em http://localhost:${PORT}`);
});