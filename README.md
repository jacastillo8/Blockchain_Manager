# Blockchain Manager
This repository contains the source code to build and operate a Hyperledger Fabric blockchain in Ubuntu 18 and up. The manager uses a REST service to generate, interact and manage Hyperledger Fabric blockchains and its deployed smart contracts. The presented tool has the capability to also operate under ARM processors by utilizing most of the fabric containers developed by [chinyati](https://github.com/chinyati/Hyperledger-Fabric-ARM64-images).

## Getting Started
1. Download and install the programs below to run the fabric network.
    1. Git
    1. Docker & Docker Compose
    1. Go 1.15.x
    1. Python 3
        1. PyYAML
        1. Ruamel.yaml
        1. Docker
    1. NodeJS & NPM
1. After download, the folder structure should look similar to the directory structure shown below.
    ```bash
    Blockchain_Manager
    ├── blockchain_base
    │   ├── ...
    │   ├── chaincode
    │   │   ├── test_contract
    │   └── ...
    ├── express_app
    └── postman_collection_bcapi
    ```
1. Load collection `postman_collection_bcapi` into Postman.
1. Navigate to `express_app` folder and install node dependencies.
    ```bash
    cd express_app
    npm install
    ```
1. Copy `express_app/.env.example` to `express_app/.env` and set `SECRET_KEY` (signs sessions) and `SETUP_KEY` (required to create admin users) to long random values. Do not commit this file.
1. Navigate to `blockchain_base/bin` and check that binaries are executables.
    1. Otherwise run `sudo chmod +x *` inside the desired architecture (i.e., arm or vanilla) to update permissions to desired binaries
1. You are now ready to create your first blockchain.

### NPM commands to run
```bash
# To run REST Service
npm run mongoUp        # Generates MongoDB container to store blockchain structure information
npm start              # Starts Blockchain service on Port 4000
# Remove all containers
npm run clean
```
### HTTPS
The service only works over HTTPS, at `https://<server>:4000`. Visits to `http://` addresses are redirected.

On its first start it creates a self-signed certificate in `express_app/certs`, which requires `openssl`. Connections are encrypted, but browsers show a warning because no authority vouches for the certificate. To avoid it, choose one:
* Get a certificate for the server's domain name (e.g., from your institution or Let's Encrypt) and set the paths of its PEM files in `TLS_CERT` (full chain) and `TLS_KEY` in `.env`. Restart the service whenever the certificate is renewed.
* Install `express_app/certs/cert.pem` as trusted on each computer. Never share `key.pem`.

The self-signed certificate covers the names and addresses the server had when it was created. If they change, delete `express_app/certs` and restart the service.

Other programs must use `https://` as well. With a self-signed certificate, turn off `SSL certificate verification` in Postman's settings, or give the program `cert.pem` to trust (e.g., `curl --cacert cert.pem`, or `NODE_EXTRA_CA_CERTS=cert.pem` for Node.js).

### Accounts
Every page and API route requires an account.
* **Admins** are created with `Create Admin User` in Postman. They manage everything.
* **Students** are created by admins in `Accounts`, one or many at a time. Each one gets a temporary password and a blockchain user with a unique ID in the selected blockchain. Students can deploy contracts and run every contract on their organization's channels, always as their own blockchain user.

The names of contracts deployed by students start with their ID (e.g., `jdoe_asset`). Fabric identifies a contract by its name and the first character of its version, so deploy `2.0` after `1.0`, not `1.1`.

To call the API from Postman or another program, create an access token in `My account` and send it as `Authorization: Bearer <token>`. In Postman, set it as the collection's `token` variable.

### Run contract methods from the browser
Log in, open a blockchain and go to its `Contracts` tab. New contracts are checked when you select their files: the form lists the functions found and reports problems before deploying (a quick check, not a security audit). Select a deployed contract to run its methods. Choose a method (admins also choose the blockchain user), then run a query (reads only) or submit a transaction (writes to the ledger).

### Analytics
Admins can follow the activity of every blockchain in `Analytics`: transactions and queries over time, response times, failures, and the use of each contract, method and user. The same figures are available as JSON from `GET /metrics`, with the optional parameters `bid`, `days` (30 by default, 0 for all) and `timeZone` (e.g., `America/Chicago`).

### Use postman collection to interact with service
* Set the collection's `token` variable to an access token from `My account`
* Create a new admin user to operate BCM (`Create Admin User`, with your `SETUP_KEY` in the `Setup-Key` header)
* Insert new sample transaction to ledger (`Insert Transaction`)
* Query submitted transaction from ledger (`Evaluate Transaction`)

## Disclaimer
This tool is not intented to be deployed for production environments, instead it is tailored for research purposes to facilitate rapid blockchain prototyping and smart contract testing.