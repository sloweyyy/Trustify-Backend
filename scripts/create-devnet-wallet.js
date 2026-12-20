require('dotenv').config();
const { Keypair, Connection, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const fs = require('fs');

async function createDevnetWallet() {
  try {
    console.log('Generating a new Solana devnet wallet...');

    // Create a new random keypair
    const keypair = Keypair.generate();
    const publicKey = keypair.publicKey.toString();

    // Save the raw secret key bytes
    const privateKeyRaw = Buffer.from(keypair.secretKey);

    // Save wallet info to a local file (not to be committed to git)
    const walletInfo = {
      publicKey,
      privateKey: privateKeyRaw.toString('base64'),
      secretKeyLength: privateKeyRaw.length,
    };

    fs.writeFileSync('.devnet-wallet.json', JSON.stringify(walletInfo, null, 2), { mode: 0o600, flag: 'wx' });
    console.log('Wallet created and saved to .devnet-wallet.json');
    console.log('Public Key:', publicKey);
    console.log('Secret Key Length:', privateKeyRaw.length, 'bytes');

    // Connect to devnet
    const connection = new Connection('https://api.devnet.solana.com', 'confirmed');

    // Request airdrop
    console.log('Requesting airdrop of 2 SOL from devnet...');
    const signature = await connection.requestAirdrop(keypair.publicKey, 5 * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(signature);

    // Check balance
    const balance = await connection.getBalance(keypair.publicKey);
    console.log(`Wallet funded with ${balance / LAMPORTS_PER_SOL} SOL`);

    console.log('Store the new devnet key in the deployment secret manager as WALLET_PRIVATE_KEY.');
    console.log('\nIMPORTANT: Keep your private key secure and do not commit it to version control!');
    console.log('============================');
  } catch (error) {
    console.error('Error creating devnet wallet:', error);
  }
}

createDevnetWallet();
