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
### Run contract methods from the browser
Log in as an admin, open a blockchain and go to its `Contracts` tab. New contracts are checked when you select their files: the form lists the functions found and reports problems before deploying (a quick check, not a security audit). Select a deployed contract to run its methods. Choose a blockchain user and a method, then run a query (reads only) or submit a transaction (writes to the ledger).

### Use postman collection to interact with service
* Create a new admin user to operate BCM (`Create Admin User`, with your `SETUP_KEY` in the `Setup-Key` header)
* Insert new sample transaction to ledger (`Insert Transaction`)
* Query submitted transaction from ledger (`Evaluate Transaction`)

## Disclaimer
This tool is not intented to be deployed for production environments, instead it is tailored for research purposes to facilitate rapid blockchain prototyping and smart contract testing.